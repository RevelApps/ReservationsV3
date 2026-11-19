import type { INestApplication } from '@nestjs/common';
import {
  AdminLocationList,
  AdminPosConnectionList,
  ExternalLink,
  ExternalLinkList,
  PosConnection,
  PosConnectionList,
} from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, grantPlatform, idempotency, probeController, signIn } from '../support/authz';
import { FakeClock, onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B27b over HTTP with the production wiring: link verification and POS
// connection records (ADM-002, ADM-003; decisions B6, T9; register DR-79 c).
// Links are entered and verified by hand by a Guestit Admin — no provider
// call (DR-02); POS records hold a provider name and status, no credentials
// (DR-03). Every change needs step-up and is audited.

const MINUTE = 60_000;
let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
const clock = new FakeClock();
let haven: { organisationId: string; locationId: string };
let kade: { organisationId: string; locationId: string };

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, controllers: [probeController()] });
  haven = await services(app).onboarding.createOrganisation(
    onboardingCommand('lnk-haven', { name: 'De Haven', town: 'Utrecht', ownerEmail: 'lnk-haven@test.invalid' }),
  );
  kade = await services(app).onboarding.createOrganisation(
    onboardingCommand('lnk-kade', { name: 'De Kade', town: 'Zwolle', ownerEmail: 'lnk-kade@test.invalid' }),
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

async function member(role: string, scope: { organisationId: string; locationId?: string }, stepUp = true) {
  const user = await createStaff(app);
  await grant(app, user.id, scope, role);
  return { user, browser: await signIn(app, user.email, { stepUp }) };
}

const audits = async (organisationId: string, action: string) =>
  (
    await owner.query<{ actor_id: string; reason: string | null; after_json: Record<string, unknown> }>(
      `SELECT actor_id, reason, after_json FROM audit_event WHERE organisation_id = $1 AND action = $2
       ORDER BY occurred_at`,
      [organisationId, action],
    )
  ).rows;

let seq = 0;
const externalId = () => `ext-${++seq}-${Date.now().toString(36)}`;
const posPath = (scope: { organisationId: string; locationId: string }) =>
  `/orgs/${scope.organisationId}/locations/${scope.locationId}/pos-connections`;

describe('external restaurant links (ADM-002)', () => {
  it('only a platform_admin proposes and verifies; support and organisation admins cannot', async () => {
    const support = await platformUser('support');
    expect((await support.browser.send('get', '/admin/external-links')).status).toBe(403);
    expect(
      (
        await support.browser.send(
          'post',
          '/admin/external-links',
          { locationId: haven.locationId, externalRestaurantId: externalId(), externalName: 'De Haven' },
          { headers: idempotency() },
        )
      ).status,
    ).toBe(403);
    const orgAdmin = await member('organisation_admin', { organisationId: haven.organisationId });
    expect((await orgAdmin.browser.send('get', '/admin/external-links')).status).toBe(404);
    // Support reads the locations for the console forms (organisation.read).
    const locations = await support.browser.send('get', '/admin/locations');
    expect(locations.status).toBe(200);
    const location = AdminLocationList.parse(locations.body).items.find((l) => l.id === haven.locationId);
    expect(location).toMatchObject({ organisationName: 'De Haven', town: 'Utrecht', archived: false });
  });

  it('every change needs step-up', async () => {
    const admin = await platformUser('platform_admin', false);
    const res = await admin.browser.send(
      'post',
      '/admin/external-links',
      { locationId: haven.locationId, externalRestaurantId: externalId(), externalName: 'De Haven' },
      { headers: idempotency() },
    );
    expect(res.status).toBe(403);
    expect(errorOf(res).code).toBe('STEP_UP_REQUIRED');
  });

  it('proposed → verified side by side, audited; unlinking needs a reason', async () => {
    const admin = await platformUser('platform_admin');
    const record = externalId();
    const proposed = await admin.browser.send(
      'post',
      '/admin/external-links',
      {
        locationId: haven.locationId,
        externalRestaurantId: record,
        externalName: 'Restaurant De Haven',
        externalTown: 'Utrecht',
        externalAddress: 'Oudegracht 1',
      },
      { headers: idempotency() },
    );
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
    const link = ExternalLink.parse(proposed.body);
    expect(link).toMatchObject({
      status: 'proposed',
      organisationName: 'De Haven',
      location: { id: haven.locationId, town: 'Utrecht' },
      external: { id: record, name: 'Restaurant De Haven', town: 'Utrecht', address: 'Oudegracht 1' },
      verifiedAt: null,
    });

    // A second open link for the same location is refused.
    const again = await admin.browser.send(
      'post',
      '/admin/external-links',
      { locationId: haven.locationId, externalRestaurantId: externalId(), externalName: 'Other' },
      { headers: idempotency() },
    );
    expect(errorOf(again).code).toBe('EXTERNAL_LINK_OPEN');

    // A stale version is refused; the right one verifies.
    const stale = await admin.browser.send(
      'post',
      `/admin/external-links/${link.id}/verify`,
      { version: link.version + 1 },
      { headers: idempotency() },
    );
    expect(errorOf(stale).code).toBe('STALE_VERSION');
    const verified = await admin.browser.send(
      'post',
      `/admin/external-links/${link.id}/verify`,
      { version: link.version },
      { headers: idempotency() },
    );
    expect(verified.status, JSON.stringify(verified.body)).toBe(200);
    const done = ExternalLink.parse(verified.body);
    expect(done.status).toBe('verified');
    expect(done.verifiedAt).not.toBeNull();
    // Verifying twice is a state conflict, not a second verification.
    const twice = await admin.browser.send(
      'post',
      `/admin/external-links/${link.id}/verify`,
      { version: done.version },
      { headers: idempotency() },
    );
    expect(errorOf(twice).code).toBe('EXTERNAL_LINK_STATE');

    // The same external record cannot be linked to a second location.
    const elsewhere = await admin.browser.send(
      'post',
      '/admin/external-links',
      { locationId: kade.locationId, externalRestaurantId: record, externalName: 'Restaurant De Haven' },
      { headers: idempotency() },
    );
    expect(errorOf(elsewhere).code).toBe('EXTERNAL_RECORD_LINKED');

    const noReason = await admin.browser.send(
      'post',
      `/admin/external-links/${link.id}/unlink`,
      { version: done.version },
      { headers: idempotency() },
    );
    expect(noReason.status).toBe(422);
    const unlinked = await admin.browser.send(
      'post',
      `/admin/external-links/${link.id}/unlink`,
      { version: done.version, reason: 'Restaurant moved to a new address' },
      { headers: idempotency() },
    );
    expect(unlinked.status, JSON.stringify(unlinked.body)).toBe(200);
    expect(ExternalLink.parse(unlinked.body)).toMatchObject({
      status: 'unlinked',
      closedReason: 'Restaurant moved to a new address',
    });

    const list = ExternalLinkList.parse((await admin.browser.send('get', '/admin/external-links')).body).items;
    expect(list.find((l) => l.id === link.id)?.status).toBe('unlinked');

    expect(await audits(haven.organisationId, 'externallink.proposed')).toEqual([
      expect.objectContaining({ actor_id: admin.user.id }),
    ]);
    expect(await audits(haven.organisationId, 'externallink.verified')).toEqual([
      expect.objectContaining({ actor_id: admin.user.id, after_json: expect.objectContaining({ status: 'verified' }) }),
    ]);
    expect(await audits(haven.organisationId, 'externallink.unlinked')).toEqual([
      expect.objectContaining({ reason: 'Restaurant moved to a new address' }),
    ]);
  });

  it('a proposed link can be rejected with a reason; a record verified twice at once leaves one link', async () => {
    const admin = await platformUser('platform_admin');
    const record = externalId();
    const make = async (scope: { locationId: string }) =>
      ExternalLink.parse(
        (
          await admin.browser.send(
            'post',
            '/admin/external-links',
            { locationId: scope.locationId, externalRestaurantId: record, externalName: 'Twin' },
            { headers: idempotency() },
          )
        ).body,
      );
    // Two proposals for the same record are allowed; only one can be verified.
    const one = await make(kade);
    const second = await services(app).onboarding.createOrganisation(onboardingCommand('lnk-twin', { town: 'Ede' }));
    const two = await make(second);
    const results = await Promise.all(
      [one, two].map((l) =>
        admin.browser.send(
          'post',
          `/admin/external-links/${l.id}/verify`,
          { version: l.version },
          { headers: idempotency() },
        ),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(errorOf(results.find((r) => r.status === 409)!).code).toBe('EXTERNAL_RECORD_LINKED');
    const { rows } = await owner.query(
      `SELECT count(*)::int AS n FROM external_restaurant_link WHERE external_restaurant_id = $1 AND status = 'verified'`,
      [record],
    );
    expect(rows).toEqual([{ n: 1 }]);

    const loser = [one, two][results.findIndex((r) => r.status === 409)]!;
    const rejected = await admin.browser.send(
      'post',
      `/admin/external-links/${loser.id}/reject`,
      { version: loser.version, reason: 'Wrong restaurant' },
      { headers: idempotency() },
    );
    expect(ExternalLink.parse(rejected.body)).toMatchObject({ status: 'rejected', closedReason: 'Wrong restaurant' });
  });

  it('the application can never delete a link or a POS record', async () => {
    await expect(owner.query(`SET ROLE guestit_app; DELETE FROM external_restaurant_link; RESET ROLE`)).rejects.toThrow(
      /permission denied/,
    );
    await owner.query('RESET ROLE');
    await expect(owner.query(`SET ROLE guestit_app; DELETE FROM pos_connection; RESET ROLE`)).rejects.toThrow(
      /permission denied/,
    );
    await owner.query('RESET ROLE');
  });
});

describe('POS connection records (ADM-003; decision T9)', () => {
  it('a location manager records one for their location (self service); duplicates refused; audited', async () => {
    const manager = await member('location_manager', haven);
    const created = await manager.browser.send(
      'post',
      posPath(haven),
      { provider: 'Guestit POS' },
      { headers: idempotency() },
    );
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const connection = PosConnection.parse(created.body);
    expect(connection).toMatchObject({ provider: 'Guestit POS', mode: 'self_service', status: 'pending' });
    // No credential field exists anywhere in the answer (DR-79 c). Block B35 adds only when a signing
    // secret was issued — a timestamp, null until then; the secret itself is never in this answer.
    const { secretIssuedAt, ...fields } = created.body as Record<string, unknown>;
    expect(secretIssuedAt).toBeNull();
    expect(JSON.stringify(fields)).not.toMatch(/credential|secret|token/i);

    const dup = await manager.browser.send(
      'post',
      posPath(haven),
      { provider: ' guestit pos'.trim().toUpperCase() },
      { headers: idempotency() },
    );
    expect(errorOf(dup).code).toBe('POS_CONNECTION_EXISTS');

    const removed = await manager.browser.send('delete', `${posPath(haven)}/${connection.id}`, undefined, {
      headers: idempotency(),
    });
    expect(removed.status, JSON.stringify(removed.body)).toBe(200);
    expect(PosConnection.parse(removed.body)).toMatchObject({ status: 'removed' });
    const again = await manager.browser.send('delete', `${posPath(haven)}/${connection.id}`, undefined, {
      headers: idempotency(),
    });
    expect(errorOf(again).code).toBe('POS_CONNECTION_REMOVED');
    const list = PosConnectionList.parse((await manager.browser.send('get', posPath(haven))).body).items;
    expect(list.find((c) => c.id === connection.id)?.status).toBe('removed');

    expect(await audits(haven.organisationId, 'integration.pos_connection_created')).toEqual(
      expect.arrayContaining([expect.objectContaining({ actor_id: manager.user.id })]),
    );
    expect(await audits(haven.organisationId, 'integration.pos_connection_removed')).toHaveLength(1);
  });

  it('a Guestit Admin records one for any restaurant (admin managed) and sees every record', async () => {
    const admin = await platformUser('platform_admin');
    const created = await admin.browser.send(
      'post',
      posPath(kade),
      { provider: 'Other POS' },
      { headers: idempotency() },
    );
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(PosConnection.parse(created.body)).toMatchObject({ mode: 'admin_managed', status: 'pending' });
    const all = await admin.browser.send('get', '/admin/pos-connections');
    expect(all.status).toBe(200);
    expect(AdminPosConnectionList.parse(all.body).items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ organisationName: 'De Kade', provider: 'Other POS', mode: 'admin_managed' }),
      ]),
    );
  });

  it('a host cannot; another organisation is out of scope; support without a live access cannot (403, as in B27a)', async () => {
    const host = await member('host', haven);
    expect((await host.browser.send('get', posPath(haven))).status).toBe(403);
    const manager = await member('location_manager', haven);
    expect((await manager.browser.send('get', posPath(kade))).status).toBe(404);
    expect(
      (await manager.browser.send('post', posPath(kade), { provider: 'Sneaky' }, { headers: idempotency() })).status,
    ).toBe(404);
    const support = await platformUser('support');
    expect((await support.browser.send('get', posPath(haven))).status).toBe(403);
    expect((await support.browser.send('get', '/admin/pos-connections')).status).toBe(403);
  });

  it('changes need step-up; a removal of an unknown id is 404', async () => {
    const manager = await member('location_manager', haven, false);
    const res = await manager.browser.send(
      'post',
      posPath(haven),
      { provider: 'Step POS' },
      { headers: idempotency() },
    );
    expect(errorOf(res).code).toBe('STEP_UP_REQUIRED');
    const stepped = await member('location_manager', haven);
    const unknown = await stepped.browser.send(
      'delete',
      `${posPath(haven)}/00000000-0000-7000-8000-000000000000`,
      undefined,
      { headers: idempotency() },
    );
    expect(unknown.status).toBe(404);
  });
});
