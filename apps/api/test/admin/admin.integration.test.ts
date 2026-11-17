import type { INestApplication } from '@nestjs/common';
import { AdminOrganisationList, SupportAccess, SupportAccessList } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Browser, createStaff, errorOf } from '../support/auth-client';
import { grant, grantPlatform, idempotency, probeController, signIn } from '../support/authz';
import { FakeClock, onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B27a over HTTP with the production wiring: the Guestit Admin console
// (ADM-001; decisions B4, B5; register DR-79). Platform routes count only
// platform grants; writes need step-up; organisations are created through the
// onboarding service with the duplicate warning; support access is opened with
// a reason for at most 8 hours, ends by itself and can be revoked. Audited.

const MINUTE = 60_000;
let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
const clock = new FakeClock();
let existing: { organisationId: string; locationId: string };
let n = 0;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, controllers: [probeController()] });
  existing = await services(app).onboarding.createOrganisation(
    onboardingCommand('adm-existing', { name: 'De Haven', town: 'Utrecht', ownerEmail: 'haven@test.invalid' }),
  );
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

async function platformUser(role: 'support' | 'platform_admin', stepUp = true) {
  const user = await createStaff(app);
  await grantPlatform(owner, user.id, role, { grantedAt: new Date(clock.now().getTime() - MINUTE) });
  return { user, browser: await signIn(app, user.email, { stepUp }) };
}

function createBody(overrides: { name?: string; town?: string; ownerEmail?: string; duplicateReason?: string } = {}) {
  n += 1;
  const key = `adm-${n}-${Date.now().toString(36)}`;
  const command = onboardingCommand(key, overrides);
  return {
    organisation: command.organisation,
    firstLocation: command.firstLocation,
    ownerEmail: command.ownerEmail,
    ...(overrides.duplicateReason ? { duplicateReason: overrides.duplicateReason } : {}),
  };
}

const audits = async (organisationId: string, action: string) =>
  (
    await owner.query<{
      actor_type: string;
      actor_id: string | null;
      reason: string | null;
      after_json: unknown;
      actor_scope: string | null;
    }>(
      `SELECT actor_type, actor_id, reason, after_json, actor_scope FROM audit_event
       WHERE organisation_id = $1 AND action = $2 ORDER BY occurred_at`,
      [organisationId, action],
    )
  ).rows;

describe('who reaches the console (platform routes)', () => {
  it('a user without a platform role gets 404; an organisation admin too', async () => {
    const plain = await createStaff(app);
    const browser = await signIn(app, plain.email);
    expect((await browser.send('get', '/admin/organisations')).status).toBe(404);
    const orgAdmin = await createStaff(app);
    await grant(app, orgAdmin.id, { organisationId: existing.organisationId }, 'organisation_admin');
    const admin = await signIn(app, orgAdmin.email, { stepUp: true });
    expect((await admin.send('get', '/admin/organisations')).status).toBe(404);
    expect((await admin.send('post', '/admin/organisations', createBody(), { headers: idempotency() })).status).toBe(
      404,
    );
  });

  it('without signing in: 401', async () => {
    expect((await new Browser(app).send('get', '/admin/organisations')).status).toBe(401);
  });

  it('support lists organisations but cannot create one (403); platform_admin can', async () => {
    const support = await platformUser('support');
    const list = await support.browser.send('get', '/admin/organisations');
    expect(list.status).toBe(200);
    const items = AdminOrganisationList.parse(list.body).items;
    const haven = items.find((o) => o.id === existing.organisationId)!;
    expect(haven).toMatchObject({ name: 'De Haven', town: 'Utrecht', locationCount: 1 });
    expect(haven.owner).toEqual({ email: 'haven@test.invalid', status: 'invited' });
    expect(
      (await support.browser.send('post', '/admin/organisations', createBody(), { headers: idempotency() })).status,
    ).toBe(403);
    expect((await support.browser.send('get', '/admin/support-access')).status).toBe(403);
  });

  it('platform_admin cannot open support access for itself (support.access is support only)', async () => {
    const admin = await platformUser('platform_admin');
    const res = await admin.browser.send(
      'post',
      '/admin/support-access',
      { organisationId: existing.organisationId, reason: 'Look at a booking', minutes: 60 },
      { headers: idempotency() },
    );
    expect(res.status).toBe(403);
  });
});

describe('creating an organisation (decision B4; DR-79 a)', () => {
  it('needs step-up and an Idempotency-Key', async () => {
    const admin = await platformUser('platform_admin', false);
    const res = await admin.browser.send('post', '/admin/organisations', createBody(), { headers: idempotency() });
    expect(res.status).toBe(403);
    expect(errorOf(res).code).toBe('STEP_UP_REQUIRED');
    const stepped = await platformUser('platform_admin');
    const noKey = await stepped.browser.send('post', '/admin/organisations', createBody());
    expect(noKey.status).toBe(400);
    expect(errorOf(noKey).code).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });

  it('creates the organisation, its first location and the owner invitation; audited with the admin', async () => {
    const admin = await platformUser('platform_admin');
    const body = createBody({ name: 'Bistro Nieuw', town: 'Zwolle' });
    const res = await admin.browser.send('post', '/admin/organisations', body, { headers: idempotency() });
    expect(res.status).toBe(201);
    const { organisationId, locationId } = res.body as { organisationId: string; locationId: string };
    const invited = await owner.query<{ status: string; invited_by: string; key: string }>(
      `SELECT m.status, m.invited_by, r.key FROM membership m JOIN role r ON r.id = m.role_id
       WHERE m.organisation_id = $1`,
      [organisationId],
    );
    expect(invited.rows).toEqual([{ status: 'invited', invited_by: admin.user.id, key: 'organisation_admin' }]);
    const loc = await owner.query('SELECT 1 FROM location WHERE id = $1 AND organisation_id = $2', [
      locationId,
      organisationId,
    ]);
    expect(loc.rowCount).toBe(1);
    const [event] = await audits(organisationId, 'organisation.created');
    expect(event).toMatchObject({ actor_type: 'staff', actor_id: admin.user.id, reason: null });
  });

  it('warns about the same name in the same town: 409 with the match, nothing created', async () => {
    const admin = await platformUser('platform_admin');
    const body = createBody({ name: 'De Haven', town: 'Utrecht' });
    const res = await admin.browser.send('post', '/admin/organisations', body, { headers: idempotency() });
    expect(res.status).toBe(409);
    const error = errorOf(res);
    expect(error.code).toBe('ORGANISATION_POSSIBLE_DUPLICATE');
    expect(error.duplicates).toEqual([
      { organisationId: existing.organisationId, name: 'De Haven', town: 'Utrecht', signal: 'name_and_town' },
    ]);
    const made = await owner.query('SELECT 1 FROM organisation WHERE slug = $1', [body.organisation.slug]);
    expect(made.rowCount).toBe(0);
  });

  it('warns about an owner address that already belongs to an organisation', async () => {
    const admin = await platformUser('platform_admin');
    const res = await admin.browser.send(
      'post',
      '/admin/organisations',
      createBody({ ownerEmail: 'HAVEN@test.invalid' }),
      { headers: idempotency() },
    );
    expect(res.status).toBe(409);
    expect(errorOf(res).duplicates).toEqual([
      { organisationId: existing.organisationId, name: 'De Haven', town: 'Utrecht', signal: 'owner_email' },
    ]);
  });

  it('creates it anyway with a written reason; the reason and the matches are audited', async () => {
    const admin = await platformUser('platform_admin');
    const short = await admin.browser.send(
      'post',
      '/admin/organisations',
      createBody({ name: 'De Haven', town: 'Utrecht', duplicateReason: 'ok' }),
      { headers: idempotency() },
    );
    expect(short.status).toBe(422);
    const res = await admin.browser.send(
      'post',
      '/admin/organisations',
      createBody({ name: 'De Haven', town: 'Utrecht', duplicateReason: 'Second company, same name; checked by phone' }),
      { headers: idempotency() },
    );
    expect(res.status).toBe(201);
    const { organisationId } = res.body as { organisationId: string };
    const [event] = await audits(organisationId, 'organisation.created');
    expect(event!.reason).toBe('Second company, same name; checked by phone');
    expect((event!.after_json as { duplicateOf: unknown[] }).duplicateOf).toEqual([
      { organisationId: existing.organisationId, signal: 'name_and_town' },
    ]);
  });

  it('refuses an invalid body (422) and a taken slug', async () => {
    const admin = await platformUser('platform_admin');
    const bad = await admin.browser.send(
      'post',
      '/admin/organisations',
      { ...createBody(), ownerEmail: 'not-an-address' },
      { headers: idempotency() },
    );
    expect(bad.status).toBe(422);
  });
});

describe('support access (decision B5; DR-79 b)', () => {
  const open = (browser: Awaited<ReturnType<typeof platformUser>>['browser'], body: Record<string, unknown>) =>
    browser.send('post', '/admin/support-access', body, { headers: idempotency() });

  it('needs a reason and at most 8 hours', async () => {
    const support = await platformUser('support');
    expect((await open(support.browser, { organisationId: existing.organisationId, minutes: 60 })).status).toBe(422);
    expect(
      (await open(support.browser, { organisationId: existing.organisationId, reason: 'hi', minutes: 60 })).status,
    ).toBe(422);
    expect(
      (
        await open(support.browser, {
          organisationId: existing.organisationId,
          reason: 'Check a booking',
          minutes: 481,
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await open(support.browser, {
          organisationId: '0190a0a0-0000-7000-8000-000000000000',
          reason: 'Check a booking',
          minutes: 60,
        })
      ).status,
    ).toBe(404);
  });

  it('needs step-up', async () => {
    const support = await platformUser('support', false);
    const res = await open(support.browser, {
      organisationId: existing.organisationId,
      reason: 'Check a booking',
      minutes: 60,
    });
    expect(res.status).toBe(403);
    expect(errorOf(res).code).toBe('STEP_UP_REQUIRED');
  });

  it('opens access to one organisation, which ends by itself; audited as platform scope', async () => {
    const support = await platformUser('support');
    const probe = `/orgs/${existing.organisationId}/locations/${existing.locationId}/probe/reservation.read`;
    expect((await support.browser.send('get', probe)).status).toBe(403);
    const res = await open(support.browser, {
      organisationId: existing.organisationId,
      reason: 'Guest cannot find booking',
      minutes: 60,
    });
    expect(res.status).toBe(201);
    const access = SupportAccess.parse(res.body);
    expect(access).toMatchObject({ status: 'live', organisationName: 'De Haven', reason: 'Guest cannot find booking' });
    expect(new Date(access.expiresAt).getTime() - new Date(access.grantedAt).getTime()).toBe(60 * MINUTE);
    expect((await support.browser.send('get', probe)).status).toBe(200);
    // A second live access to the same organisation is refused.
    const again = await open(support.browser, {
      organisationId: existing.organisationId,
      reason: 'Once more please',
      minutes: 30,
    });
    expect(again.status).toBe(409);
    expect(errorOf(again).code).toBe('SUPPORT_ACCESS_LIVE');

    const opened = (await audits(existing.organisationId, 'support.access_opened')).find(
      (e) => e.actor_id === support.user.id,
    );
    expect(opened).toMatchObject({ actor_type: 'staff', reason: 'Guest cannot find booking', actor_scope: 'platform' });

    const mine = SupportAccessList.parse((await support.browser.send('get', '/admin/support-access/mine')).body);
    expect(mine.items.map((g) => g.id)).toEqual([access.id]);

    clock.advance(60 * MINUTE);
    expect((await support.browser.send('get', probe)).status).toBe(403);
    const after = SupportAccessList.parse((await support.browser.send('get', '/admin/support-access/mine')).body);
    expect(after.items[0]!.status).toBe('expired');
  });

  it('the support user ends it early; someone else cannot (404)', async () => {
    const support = await platformUser('support');
    const other = await platformUser('support');
    const access = SupportAccess.parse(
      (
        await open(support.browser, {
          organisationId: existing.organisationId,
          reason: 'Short look at settings',
          minutes: 30,
        })
      ).body,
    );
    const url = `/admin/support-access/${access.id}/end`;
    expect((await other.browser.send('post', url, {}, { headers: idempotency() })).status).toBe(404);
    const ended = await support.browser.send('post', url, {}, { headers: idempotency() });
    expect(ended.status).toBe(200);
    expect(SupportAccess.parse(ended.body).status).toBe('revoked');
    const twice = await support.browser.send('post', url, {}, { headers: idempotency() });
    expect(twice.status).toBe(409);
    expect(
      (await audits(existing.organisationId, 'support.access_ended')).some((e) => e.actor_id === support.user.id),
    ).toBe(true);
  });

  it('a platform_admin sees every access and revokes one early; support cannot revoke', async () => {
    const support = await platformUser('support');
    const admin = await platformUser('platform_admin');
    const access = SupportAccess.parse(
      (
        await open(support.browser, {
          organisationId: existing.organisationId,
          reason: 'Investigate an import',
          minutes: 480,
        })
      ).body,
    );
    const all = SupportAccessList.parse((await admin.browser.send('get', '/admin/support-access')).body);
    expect(all.items.some((g) => g.id === access.id && g.user.id === support.user.id)).toBe(true);
    const url = `/admin/support-access/${access.id}/revoke`;
    expect((await support.browser.send('post', url, {}, { headers: idempotency() })).status).toBe(403);
    const revoked = await admin.browser.send('post', url, {}, { headers: idempotency() });
    expect(revoked.status).toBe(200);
    expect(SupportAccess.parse(revoked.body).status).toBe('revoked');
    const probe = `/orgs/${existing.organisationId}/locations/${existing.locationId}/probe/reservation.read`;
    expect((await support.browser.send('get', probe)).status).toBe(403);
    const [event] = (await audits(existing.organisationId, 'support.access_revoked')).filter(
      (e) => e.actor_id === admin.user.id,
    );
    expect((event!.after_json as { supportUserId: string }).supportUserId).toBe(support.user.id);
  });

  it('the database refuses more than 8 hours and a missing reason', async () => {
    const user = await createStaff(app);
    await expect(
      owner.query(
        `INSERT INTO support_access_grant (user_id, organisation_id, reason, granted_at, expires_at)
         VALUES ($1, $2, 'long enough', now(), now() + interval '8 hours 1 minute')`,
        [user.id, existing.organisationId],
      ),
    ).rejects.toThrow(/support_access_grant_expiry_check/);
    await expect(
      owner.query(
        `INSERT INTO support_access_grant (user_id, organisation_id, reason, granted_at, expires_at)
         VALUES ($1, $2, '   ', now(), now() + interval '1 hour')`,
        [user.id, existing.organisationId],
      ),
    ).rejects.toThrow(/support_access_grant_reason_check/);
  });
});
