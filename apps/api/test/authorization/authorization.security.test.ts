import type { INestApplication } from '@nestjs/common';
import { Me, Membership, DEVICE_COOKIE, PERMISSION_KEYS } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SYSTEM_ACTOR } from '../../src/modules/audit/audit-writer';
import { InvitationService } from '../../src/modules/authorization/invitation.service';
import { MembershipService } from '../../src/modules/authorization/membership.service';
import { Browser, createStaff, errorOf, PASSWORD } from '../support/auth-client';
import {
  documentedMatrix,
  grant,
  grantPlatform,
  grantSupportAccess,
  idempotency,
  probeController,
  type RoleKey,
  signIn,
} from '../support/authz';
import { FakeClock, onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B06 over HTTP with the production wiring: the real access guard, the
// session cookie, memberships and roles in the database. Permission probes
// (test-only routes, one per permission) show what the server decides.

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
const clock = new FakeClock();
let orgA: { organisationId: string; locationId: string };
let loc2: string;
let orgB: { organisationId: string; locationId: string };
let admin: { id: string; email: string };

const probe = (org: { organisationId: string }, locationId: string, permission: string) =>
  `/orgs/${org.organisationId}/locations/${locationId}/probe/${permission}`;
const inviteUrl = (org: { organisationId: string }) => `/orgs/${org.organisationId}/users/invite`;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, controllers: [probeController()] });
  const { onboarding, locations } = services(app);
  orgA = await onboarding.createOrganisation(onboardingCommand('authz-a', { ownerEmail: 'owner-a@test.invalid' }));
  loc2 = (
    await locations.create(
      { organisationId: orgA.organisationId },
      {
        name: 'Second',
        slug: 'second',
        publicSlug: 'authz-a-second',
        timezone: 'Europe/Amsterdam',
        address: { line: null, postalCode: null, town: 'Leiden', country: 'NL' },
      },
      SYSTEM_ACTOR,
    )
  ).id;
  orgB = await onboarding.createOrganisation(onboardingCommand('authz-b'));
  admin = await createStaff(app, { name: 'Admin A' });
  await grant(app, admin.id, { organisationId: orgA.organisationId }, 'organisation_admin');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

/** A user with one membership, signed in. */
async function member(role: string, scope: { organisationId: string; locationId?: string }, pin?: string) {
  const user = await createStaff(app, pin ? { pin } : {});
  const membershipId = await grant(app, user.id, scope, role);
  return { ...user, membershipId, browser: await signIn(app, user.email) };
}

describe('401 / 403 / 404 (acceptance 1)', () => {
  it('no session → 401, no permission → 403, out of scope → 404', async () => {
    expect((await new Browser(app).send('get', probe(orgA, orgA.locationId, 'reservation.read'))).status).toBe(401);
    const floor = await member('floor_staff', { ...orgA });
    expect((await floor.browser.send('get', probe(orgA, orgA.locationId, 'settings.modify'))).status).toBe(403);
    expect((await floor.browser.send('get', probe(orgB, orgB.locationId, 'reservation.read'))).status).toBe(404);
    // Another location of the same organisation is not theirs either.
    expect((await floor.browser.send('get', probe(orgA, loc2, 'reservation.read'))).status).toBe(404);
  });
});

describe('the matrix per role, enforced by the server (matrix tests)', () => {
  const matrix = documentedMatrix();
  const orgRoles: RoleKey[] = [
    'floor_staff',
    'host',
    'reservation_manager',
    'location_manager',
    'organisation_admin',
    'read_only',
  ];

  for (const role of orgRoles) {
    it(`${role}: exactly the documented permissions at its location`, async () => {
      const scope = role === 'organisation_admin' ? { organisationId: orgA.organisationId } : { ...orgA };
      const { browser } = await member(role, scope);
      for (const permission of PERMISSION_KEYS) {
        const expected = matrix.get(role)!.get(permission) === 'denied' ? 403 : 200;
        expect(
          (await browser.send('get', probe(orgA, orgA.locationId, permission))).status,
          `${role} ${permission}`,
        ).toBe(expected);
      }
    });
  }

  it('platform_admin: the documented permissions in any organisation (platform scope)', async () => {
    const user = await createStaff(app);
    await grantPlatform(owner, user.id, 'platform_admin', { grantedAt: new Date(clock.now().getTime() - 60 * MINUTE) });
    const browser = await signIn(app, user.email);
    for (const permission of PERMISSION_KEYS) {
      const expected = matrix.get('platform_admin')!.get(permission) === 'denied' ? 403 : 200;
      expect(
        (await browser.send('get', probe(orgB, orgB.locationId, permission))).status,
        `platform_admin ${permission}`,
      ).toBe(expected);
    }
  });

  // Block B27a (register DR-79 b): support holds only the console permissions everywhere;
  // the rest of its documented permissions apply to an organisation with live support access.
  const CONSOLE = new Set<string>(['organisation.read', 'support.access']);

  it('support without support access: only the console permissions', async () => {
    const user = await createStaff(app);
    await grantPlatform(owner, user.id, 'support', { grantedAt: new Date(clock.now().getTime() - 60 * MINUTE) });
    const browser = await signIn(app, user.email);
    for (const permission of PERMISSION_KEYS) {
      expect(
        (await browser.send('get', probe(orgB, orgB.locationId, permission))).status,
        `support ${permission}`,
      ).toBe(CONSOLE.has(permission) ? 200 : 403);
    }
  });

  it('support with support access: the documented permissions in that organisation only', async () => {
    const user = await createStaff(app);
    await grantPlatform(owner, user.id, 'support', { grantedAt: new Date(clock.now().getTime() - 60 * MINUTE) });
    await grantSupportAccess(owner, user.id, orgB.organisationId, {
      grantedAt: new Date(clock.now().getTime() - MINUTE),
      expiresAt: new Date(clock.now().getTime() + 7 * 60 * MINUTE),
    });
    const browser = await signIn(app, user.email);
    for (const permission of PERMISSION_KEYS) {
      const expected = matrix.get('support')!.get(permission) === 'denied' ? 403 : 200;
      expect(
        (await browser.send('get', probe(orgB, orgB.locationId, permission))).status,
        `support ${permission} (with access)`,
      ).toBe(expected);
      expect(
        (await browser.send('get', probe(orgA, orgA.locationId, permission))).status,
        `support ${permission} (other organisation)`,
      ).toBe(CONSOLE.has(permission) ? 200 : 403);
    }
  });

  it('support access ends at its expiry; the platform membership ends everything', async () => {
    const user = await createStaff(app);
    await grantPlatform(owner, user.id, 'support', {
      grantedAt: clock.now(),
      expiresAt: new Date(clock.now().getTime() + 120 * MINUTE),
    });
    await grantSupportAccess(owner, user.id, orgB.organisationId, {
      grantedAt: clock.now(),
      expiresAt: new Date(clock.now().getTime() + 60 * MINUTE),
    });
    const browser = await signIn(app, user.email);
    expect((await browser.send('get', probe(orgB, orgB.locationId, 'reservation.read'))).status).toBe(200);
    clock.advance(60 * MINUTE);
    expect((await browser.send('get', probe(orgB, orgB.locationId, 'reservation.read'))).status).toBe(403);
    clock.advance(60 * MINUTE);
    expect((await browser.send('get', probe(orgB, orgB.locationId, 'reservation.read'))).status).toBe(404);
  });
});

describe('Floor Staff (acceptance 5; decision B3)', () => {
  it('sets a visit status and records a redemption; 403 on create, modify and cancel', async () => {
    const floor = await member('floor_staff', { ...orgA });
    const post = (permission: string) =>
      floor.browser.send('post', probe(orgA, orgA.locationId, permission), {}, { headers: idempotency() });
    expect((await post('reservation.service')).status).toBe(200);
    for (const permission of ['reservation.create', 'reservation.modify', 'reservation.cancel', 'table.assign']) {
      const res = await post(permission);
      expect(res.status, permission).toBe(403);
      expect(errorOf(res).code).toBe('FORBIDDEN');
    }
  });
});

describe('organisation_admin acts on every location of its own organisation and none of another (acceptance 6)', () => {
  it('both locations of A; nothing of B', async () => {
    const browser = await signIn(app, admin.email);
    for (const locationId of [orgA.locationId, loc2]) {
      expect((await browser.send('get', `/orgs/${orgA.organisationId}/locations/${locationId}`)).status).toBe(200);
      const created = await browser.send(
        'post',
        probe(orgA, locationId, 'reservation.create'),
        {},
        {
          headers: idempotency(),
        },
      );
      expect(created.status).toBe(200);
    }
    expect((await browser.send('get', `/orgs/${orgB.organisationId}/locations`)).status).toBe(404);
    expect((await browser.send('get', probe(orgB, orgB.locationId, 'reservation.read'))).status).toBe(404);
  });

  it('each user lists only the locations in their scope (register DR-36)', async () => {
    const list = async (browser: Browser) =>
      ((await browser.send('get', `/orgs/${orgA.organisationId}/locations`)).body as { items: { id: string }[] }).items
        .map((location) => location.id)
        .sort();
    expect(await list(await signIn(app, admin.email))).toEqual([orgA.locationId, loc2].sort());
    const host = await member('host', { organisationId: orgA.organisationId, locationId: loc2 });
    expect(await list(host.browser)).toEqual([loc2]);
  });

  it('GET /me lists the memberships with their effective permissions', async () => {
    const me = Me.parse((await (await signIn(app, admin.email)).send('get', '/me')).body);
    const documented = [...documentedMatrix().get('organisation_admin')!]
      .filter(([, cell]) => cell !== 'denied')
      .map(([permission]) => permission)
      .sort();
    expect(me.memberships).toEqual([
      expect.objectContaining({
        scope: 'organisation',
        organisationId: orgA.organisationId,
        locationId: null,
        role: { key: 'organisation_admin', name: 'Organisation administrator' },
        permissions: documented,
      }),
    ]);
  });
});

describe('invitations (AUTH-004)', () => {
  it('needs a step-up and an Idempotency-Key; a new person sets a password and is signed in', async () => {
    const plain = await signIn(app, admin.email);
    const body = { email: 'new-host@test.invalid', name: 'Nieuwe Host', roleKey: 'host', locationId: orgA.locationId };
    expect(errorOf(await plain.send('post', inviteUrl(orgA), body, { headers: idempotency() })).code).toBe(
      'STEP_UP_REQUIRED',
    );
    const browser = await signIn(app, admin.email, { stepUp: true });
    expect(errorOf(await browser.send('post', inviteUrl(orgA), body)).code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    const res = await browser.send('post', inviteUrl(orgA), body, { headers: idempotency() });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const invitation = Membership.parse(res.body);
    expect(invitation).toMatchObject({ status: 'invited', role: { key: 'host' }, locationId: orgA.locationId });
    const outbox = await owner.query('SELECT template FROM email_outbox WHERE membership_id = $1', [invitation.id]);
    expect(outbox.rows).toEqual([{ template: 'invitation' }]);

    // Not active before acceptance.
    expect((await new Browser(app).login('new-host@test.invalid', PASSWORD)).status).toBe(401);
    const token = await app.get(InvitationService).issueToken(invitation.id);
    const invitee = new Browser(app);
    const weak = await invitee.send('post', '/auth/invitations/accept', { token, password: 'short' });
    expect(errorOf(weak).code).toBe('PASSWORD_POLICY');
    const accepted = await invitee.send('post', '/auth/invitations/accept', { token, password: PASSWORD });
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    const me = Me.parse((await invitee.send('get', '/me')).body);
    expect(me.user.name).toBe('Nieuwe Host');
    expect(me.memberships).toEqual([
      expect.objectContaining({
        scope: 'location',
        locationId: orgA.locationId,
        role: expect.objectContaining({ key: 'host' }),
      }),
    ]);
    expect(me.session.activeOrganisationId).toBe(orgA.organisationId);
    // The link is used up (single use), not only made useless by the membership's new state.
    const link = await owner.query('SELECT consumed_at FROM one_time_token WHERE membership_id = $1', [invitation.id]);
    expect(link.rows).toEqual([{ consumed_at: expect.any(Date) }]);
    expect(
      errorOf(await new Browser(app).send('post', '/auth/invitations/accept', { token, password: PASSWORD })).code,
    ).toBe('TOKEN_INVALID');
    expect((await new Browser(app).login('new-host@test.invalid', PASSWORD)).status).toBe(200);
  });

  it('an existing account confirms its own password; the invitation never replaces it', async () => {
    const existing = await createStaff(app);
    const browser = await signIn(app, admin.email, { stepUp: true });
    const res = await browser.send(
      'post',
      inviteUrl(orgA),
      { email: existing.email, name: 'Ignored', roleKey: 'read_only' },
      { headers: idempotency() },
    );
    expect(res.status).toBe(201);
    const token = await app.get(InvitationService).issueToken(Membership.parse(res.body).id);
    const wrong = await new Browser(app).send('post', '/auth/invitations/accept', {
      token,
      password: 'a new password 2026',
    });
    expect(errorOf(wrong).code).toBe('INVALID_CREDENTIALS');
    const ok = await new Browser(app).send('post', '/auth/invitations/accept', { token, password: PASSWORD });
    expect(ok.status).toBe(200);
    expect((await new Browser(app).login(existing.email, 'a new password 2026')).status).toBe(401);
    expect((await new Browser(app).login(existing.email, PASSWORD)).status).toBe(200);
  });

  it('expires after 7 days; a withdrawn invitation cannot be accepted; a second live one is refused', async () => {
    const browser = await signIn(app, admin.email, { stepUp: true });
    const invite = async (email: string) =>
      Membership.parse(
        (
          await browser.send(
            'post',
            inviteUrl(orgA),
            { email, name: 'X', roleKey: 'floor_staff', locationId: loc2 },
            { headers: idempotency() },
          )
        ).body,
      );
    const late = await invite('late@test.invalid');
    const lateToken = await app.get(InvitationService).issueToken(late.id);
    const withdrawn = await invite('withdrawn@test.invalid');
    const withdrawnToken = await app.get(InvitationService).issueToken(withdrawn.id);

    const again = await browser.send(
      'post',
      inviteUrl(orgA),
      { email: 'withdrawn@test.invalid', name: 'X', roleKey: 'host', locationId: loc2 },
      { headers: idempotency() },
    );
    expect(again.status).toBe(409);
    expect(errorOf(again).code).toBe('MEMBERSHIP_EXISTS');

    expect(
      (await browser.send('delete', `/memberships/${withdrawn.id}`, undefined, { headers: idempotency() })).status,
    ).toBe(204);
    const refused = await new Browser(app).send('post', '/auth/invitations/accept', {
      token: withdrawnToken,
      password: PASSWORD,
    });
    expect(errorOf(refused).code).toBe('TOKEN_INVALID');

    clock.advance(7 * DAY);
    const expired = await new Browser(app).send('post', '/auth/invitations/accept', {
      token: lateToken,
      password: PASSWORD,
    });
    expect(errorOf(expired).code).toBe('TOKEN_INVALID');
  });

  it('onboarding invites the owner as organisation_admin; accepting makes them administrator', async () => {
    const { rows } = await owner.query<{ id: string; status: string; key: string; location_id: string | null }>(
      `SELECT m.id, m.status, r.key, m.location_id FROM membership m
       JOIN role r ON r.id = m.role_id JOIN user_ u ON u.id = m.user_id
       WHERE u.email = 'owner-a@test.invalid' AND m.organisation_id = $1`,
      [orgA.organisationId],
    );
    expect(rows).toEqual([{ id: expect.any(String), status: 'invited', key: 'organisation_admin', location_id: null }]);
    const token = await app.get(InvitationService).issueToken(rows[0]!.id);
    const ownerBrowser = new Browser(app);
    const ok = await ownerBrowser.send('post', '/auth/invitations/accept', {
      token,
      password: 'owner password 2026!',
      name: 'Eigenaar A',
    });
    expect(ok.status).toBe(200);
    const me = Me.parse((await ownerBrowser.send('get', '/me')).body);
    expect(me.memberships[0]).toMatchObject({ scope: 'organisation', role: { key: 'organisation_admin' } });
  });
});

describe('a role or scope in a body changes nothing; the role ceiling (acceptance 4; register DR-46)', () => {
  it('extra fields are refused and nothing is created', async () => {
    const browser = await signIn(app, admin.email, { stepUp: true });
    const before = await owner.query('SELECT count(*)::int AS n FROM membership');
    const base = { email: 'mass@test.invalid', name: 'Mass', roleKey: 'host', locationId: orgA.locationId };
    for (const extra of [
      { permissions: ['user.manage'] },
      { organisationId: orgB.organisationId },
      { status: 'active' },
      { scope: 'organisation' },
    ]) {
      const res = await browser.send('post', inviteUrl(orgA), { ...base, ...extra }, { headers: idempotency() });
      expect(res.status, JSON.stringify(extra)).toBe(422);
    }
    const accept = await new Browser(app).send('post', '/auth/invitations/accept', {
      token: 'a'.repeat(43),
      password: PASSWORD,
      roleKey: 'organisation_admin',
    });
    expect(accept.status).toBe(422);
    expect((await owner.query('SELECT count(*)::int AS n FROM membership')).rows).toEqual(before.rows);
  });

  it('a location manager invites only within their location and never above their own role', async () => {
    const manager = await member('location_manager', { ...orgA });
    await manager.browser.send('post', '/auth/step-up', { password: PASSWORD });
    const invite = (body: object) => manager.browser.send('post', inviteUrl(orgA), body, { headers: idempotency() });
    const person = (n: string) => ({ email: `lm-${n}@test.invalid`, name: `LM ${n}` });

    expect((await invite({ ...person('1'), roleKey: 'host', locationId: orgA.locationId })).status).toBe(201);
    expect((await invite({ ...person('2'), roleKey: 'reservation_manager', locationId: orgA.locationId })).status).toBe(
      201,
    );
    expect((await invite({ ...person('3'), roleKey: 'location_manager', locationId: orgA.locationId })).status).toBe(
      201,
    );
    const up = await invite({ ...person('4'), roleKey: 'organisation_admin' });
    expect(errorOf(up).code).toBe('ROLE_NOT_GRANTABLE');
    expect((await invite({ ...person('5'), roleKey: 'read_only' })).status).toBe(403);
    expect((await invite({ ...person('6'), roleKey: 'host', locationId: loc2 })).status).toBe(404);
    expect((await invite({ ...person('7'), roleKey: 'host', locationId: orgB.locationId })).status).toBe(404);
    expect(errorOf(await invite({ ...person('8'), roleKey: 'platform_admin', locationId: orgA.locationId })).code).toBe(
      'UNKNOWN_ROLE',
    );
    expect((await invite({ ...person('9'), roleKey: 'host' })).status).toBe(403);
  });

  it('a role that does not fit the scope is refused; without user.manage nobody invites', async () => {
    const browser = await signIn(app, admin.email, { stepUp: true });
    const misfit = await browser.send(
      'post',
      inviteUrl(orgA),
      { email: 'fit@test.invalid', name: 'Fit', roleKey: 'host' },
      { headers: idempotency() },
    );
    expect(misfit.status).toBe(422);
    const host = await member('host', { ...orgA });
    await host.browser.send('post', '/auth/step-up', { password: PASSWORD });
    const res = await host.browser.send(
      'post',
      inviteUrl(orgA),
      { email: 'nope@test.invalid', name: 'Nope', roleKey: 'floor_staff', locationId: orgA.locationId },
      { headers: idempotency() },
    );
    expect(errorOf(res).code).toBe('FORBIDDEN');
  });
});

describe('custom roles are evaluated like the standard ones (register DR-44)', () => {
  it('an organisation’s own role grants exactly its permissions, and its holder cannot grant more', async () => {
    // Created by the owner: the routes for custom roles arrive in block B22.
    const { rows } = await owner.query<{ id: string }>(
      `INSERT INTO role (organisation_id, key, name, scope_type, system)
       VALUES ($1, 'team_lead', 'Team lead', 'location', false) RETURNING id`,
      [orgA.organisationId],
    );
    await owner.query(
      `INSERT INTO role_permission (role_id, permission_key) VALUES ($1, 'user.manage'), ($1, 'location.read')`,
      [rows[0]!.id],
    );
    const lead = await member('team_lead', { ...orgA });
    expect((await lead.browser.send('get', probe(orgA, orgA.locationId, 'user.manage'))).status).toBe(200);
    expect((await lead.browser.send('get', probe(orgA, orgA.locationId, 'reservation.read'))).status).toBe(403);

    await lead.browser.send('post', '/auth/step-up', { password: PASSWORD });
    const invite = (roleKey: string, email: string) =>
      lead.browser.send(
        'post',
        inviteUrl(orgA),
        { email, name: 'Lead invitee', roleKey, locationId: orgA.locationId },
        { headers: idempotency() },
      );
    expect(errorOf(await invite('host', 'lead-host@test.invalid')).code).toBe('ROLE_NOT_GRANTABLE');
    expect((await invite('team_lead', 'lead-peer@test.invalid')).status).toBe(201);

    const host = await member('host', { ...orgA });
    const revoke = await lead.browser.send('delete', `/memberships/${host.membershipId}`, undefined, {
      headers: idempotency(),
    });
    expect(errorOf(revoke).code).toBe('ROLE_NOT_GRANTABLE');
    // Another organisation cannot use A's role.
    const outsider = await createStaff(app);
    await expect(grant(app, outsider.id, { ...orgB }, 'team_lead')).rejects.toThrow(/unknown role/);
  });
});

describe('revoking (AUTH-005; acceptance 2)', () => {
  it('takes effect at once on existing sessions', async () => {
    const host = await member('host', { ...orgA });
    expect((await host.browser.send('get', probe(orgA, orgA.locationId, 'reservation.read'))).status).toBe(200);
    const browser = await signIn(app, admin.email, { stepUp: true });
    const res = await browser.send('delete', `/memberships/${host.membershipId}`, undefined, {
      headers: idempotency(),
    });
    expect(res.status).toBe(204);
    expect((await host.browser.send('get', probe(orgA, orgA.locationId, 'reservation.read'))).status).toBe(404);
    expect(Me.parse((await host.browser.send('get', '/me')).body).memberships).toEqual([]);
    // Repeating it changes nothing.
    expect(
      (await browser.send('delete', `/memberships/${host.membershipId}`, undefined, { headers: idempotency() })).status,
    ).toBe(204);
    const audit = await owner.query(
      "SELECT count(*)::int AS n FROM audit_event WHERE entity_id = $1 AND action = 'auth.membership_revoked'",
      [host.membershipId],
    );
    expect(audit.rows).toEqual([{ n: 1 }]);
  });

  it('ends the sessions bound to the organisation (an accepted invitation’s session)', async () => {
    const browser = await signIn(app, admin.email, { stepUp: true });
    const invitation = Membership.parse(
      (
        await browser.send(
          'post',
          inviteUrl(orgA),
          { email: 'bound@test.invalid', name: 'Bound', roleKey: 'host', locationId: orgA.locationId },
          { headers: idempotency() },
        )
      ).body,
    );
    const token = await app.get(InvitationService).issueToken(invitation.id);
    const invitee = new Browser(app);
    expect((await invitee.send('post', '/auth/invitations/accept', { token, password: PASSWORD })).status).toBe(200);
    expect(
      (await browser.send('delete', `/memberships/${invitation.id}`, undefined, { headers: idempotency() })).status,
    ).toBe(204);
    expect((await invitee.send('get', '/me')).status).toBe(401);
  });

  it('a location manager revokes within their location only, and never a role above their own', async () => {
    const manager = await member('location_manager', { ...orgA });
    await manager.browser.send('post', '/auth/step-up', { password: PASSWORD });
    const revoke = (id: string) =>
      manager.browser.send('delete', `/memberships/${id}`, undefined, { headers: idempotency() });
    const host = await member('host', { ...orgA });
    expect((await revoke(host.membershipId)).status).toBe(204);
    const elsewhere = await member('host', { organisationId: orgA.organisationId, locationId: loc2 });
    expect((await revoke(elsewhere.membershipId)).status).toBe(404);
    const adminMembership = (
      await owner.query<{ id: string }>("SELECT id FROM membership WHERE user_id = $1 AND status = 'active'", [
        admin.id,
      ])
    ).rows[0]!.id;
    expect((await revoke(adminMembership)).status).toBe(403);
    const unknown = '0192f0a0-0000-7000-8000-00000000dead';
    expect((await revoke(unknown)).status).toBe(404);
    expect((await revoke('not-a-uuid')).status).toBe(404);
  });
});

describe('the last administrator (register DR-47)', () => {
  it('cannot remove themselves, and two administrators cannot remove each other at once', async () => {
    const orgC = await services(app).onboarding.createOrganisation(onboardingCommand('authz-c'));
    const first = await createStaff(app);
    const firstId = await grant(app, first.id, { organisationId: orgC.organisationId }, 'organisation_admin');
    const firstBrowser = await signIn(app, first.email, { stepUp: true });
    const self = await firstBrowser.send('delete', `/memberships/${firstId}`, undefined, { headers: idempotency() });
    expect(self.status).toBe(409);
    expect(errorOf(self).code).toBe('LAST_ADMINISTRATOR');

    const second = await createStaff(app);
    const secondId = await grant(app, second.id, { organisationId: orgC.organisationId }, 'organisation_admin');
    const secondBrowser = await signIn(app, second.email, { stepUp: true });
    const results = await Promise.all([
      firstBrowser.send('delete', `/memberships/${secondId}`, undefined, { headers: idempotency() }),
      secondBrowser.send('delete', `/memberships/${firstId}`, undefined, { headers: idempotency() }),
    ]);
    const statuses = results.map((res) => res.status).sort();
    expect(statuses[0]).toBe(204);
    expect([404, 409]).toContain(statuses[1]);
    const { rows } = await owner.query(
      `SELECT count(*)::int AS n FROM membership m JOIN role r ON r.id = m.role_id
       WHERE m.organisation_id = $1 AND m.status = 'active' AND r.key = 'organisation_admin'`,
      [orgC.organisationId],
    );
    expect(rows).toEqual([{ n: 1 }]);
  });

  it('a request that loses its own scope while it waits answers 404, not 403 (register DR-80)', async () => {
    // The state the slower of two simultaneous removals meets after the lock:
    // the guard let it in, then the other administrator removed its membership.
    const orgD = await services(app).onboarding.createOrganisation(onboardingCommand('authz-d'));
    const first = await createStaff(app);
    const firstId = await grant(app, first.id, { organisationId: orgD.organisationId }, 'organisation_admin');
    const second = await createStaff(app);
    const secondId = await grant(app, second.id, { organisationId: orgD.organisationId }, 'organisation_admin');
    await owner.query(`UPDATE membership SET status = 'revoked', revoked_at = now(), revoked_by = $2 WHERE id = $1`, [
      firstId,
      second.id,
    ]);
    const caught = await app
      .get(MembershipService)
      .revoke({ userId: first.id, scope: { organisationId: orgD.organisationId }, reach: 'all' }, secondId)
      .then(
        () => null,
        (error: unknown) => error as { status?: number; code?: string },
      );
    expect(caught?.status).toBe(404);
    expect(caught?.code).toBe('NOT_FOUND');
    const { rows } = await owner.query(`SELECT status FROM membership WHERE id = $1`, [secondId]);
    expect(rows).toEqual([{ status: 'active' }]);
  });
});

describe('PIN switching with real memberships (register DR-39 bound)', () => {
  it('a location manager trusts a device; only staff of that location can PIN-switch on it', async () => {
    const manager = await member('location_manager', { ...orgA });
    await manager.browser.send('post', '/auth/step-up', { password: PASSWORD });
    const trusted = await manager.browser.send('post', '/auth/devices', { ...orgA, label: 'Host stand' });
    expect(trusted.status, JSON.stringify(trusted.body)).toBe(201);
    const deviceId = (trusted.body as { id: string }).id;
    const device = new Browser(app);
    device.cookies.set(DEVICE_COOKIE, manager.browser.cookies.get(DEVICE_COOKIE)!);

    const here = await member('host', { ...orgA }, '482915');
    const there = await member('host', { organisationId: orgA.organisationId, locationId: loc2 }, '482916');
    const staff = (await device.send('get', `/auth/devices/${deviceId}/staff`)).body as { items: { userId: string }[] };
    expect(staff.items.map((item) => item.userId)).toContain(here.id);
    expect(staff.items.map((item) => item.userId)).not.toContain(there.id);
    expect((await device.send('post', '/auth/pin-switch', { userId: here.id, pin: '482915' })).status).toBe(200);
    expect(errorOf(await device.send('post', '/auth/pin-switch', { userId: there.id, pin: '482916' })).code).toBe(
      'PIN_INVALID',
    );
    // A host may not trust devices (device.trust).
    await here.browser.send('post', '/auth/step-up', { password: PASSWORD });
    expect((await here.browser.send('post', '/auth/devices', { ...orgA, label: 'Mine' })).status).toBe(403);
  });
});

describe('invitation links never rest in clear', () => {
  it('the token appears in no response and no row', async () => {
    const browser = await signIn(app, admin.email, { stepUp: true });
    const invitation = Membership.parse(
      (
        await browser.send(
          'post',
          inviteUrl(orgA),
          { email: 'scan@test.invalid', name: 'Scan', roleKey: 'host', locationId: orgA.locationId },
          { headers: idempotency() },
        )
      ).body,
    );
    const token = await app.get(InvitationService).issueToken(invitation.id);
    const invitee = new Browser(app);
    await invitee.send('post', '/auth/invitations/accept', { token, password: PASSWORD });
    const bodies = [...browser.seen, ...invitee.seen].map((res) => res.text ?? '').join('\n');
    expect(bodies.includes(token)).toBe(false);
    for (const table of ['one_time_token', 'email_outbox', 'audit_event', 'membership', 'platform_audit_event']) {
      const { rows } = await owner.query<{ dump: string }>(
        `SELECT coalesce(string_agg(t::text, ' '), '') AS dump FROM ${table} t`,
      );
      expect(rows[0]!.dump.includes(token), table).toBe(false);
    }
  });
});
