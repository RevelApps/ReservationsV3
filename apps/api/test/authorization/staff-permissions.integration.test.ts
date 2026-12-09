import type { INestApplication } from '@nestjs/common';
import { StaffList, StaffMember } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, idempotency, probeController, signIn } from '../support/authz';
import { FakeClock, onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// FEAT-015 over HTTP with the production wiring: Settings → Staff of a
// location, per-person permission overrides applied by app_user_grants on the
// next request, the ceiling, Floor Staff change/cancel (DR-133), the audit
// (AC-1 to AC-5; register DR-152).

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
const clock = new FakeClock();
let org: { organisationId: string; locationId: string };
let other: { organisationId: string; locationId: string };
let manager: { id: string; email: string; membershipId: string };

const base = (o = org) => `/orgs/${o.organisationId}/locations/${o.locationId}/staff`;
const probe = (permission: string, o = org) =>
  `/orgs/${o.organisationId}/locations/${o.locationId}/probe/${permission}`;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, controllers: [probeController()] });
  org = await services(app).onboarding.createOrganisation(onboardingCommand('feat015-a'));
  other = await services(app).onboarding.createOrganisation(onboardingCommand('feat015-b'));
  const user = await createStaff(app, { name: 'Mila Manager' });
  manager = { ...user, membershipId: await grant(app, user.id, org, 'location_manager') };
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

async function person(role: string, name: string, scope: { organisationId: string; locationId?: string } = org) {
  const user = await createStaff(app, { name });
  const membershipId = await grant(app, user.id, scope, role);
  return { ...user, membershipId };
}

async function memberOf(browser: Awaited<ReturnType<typeof signIn>>, membershipId: string) {
  const list = StaffList.parse((await browser.send('get', base())).body);
  return list.items.find((m) => m.membershipId === membershipId)!;
}

const put = (
  browser: Awaited<ReturnType<typeof signIn>>,
  membershipId: string,
  what: 'permissions' | 'role',
  body: object,
) => browser.send('put', `${base()}/${membershipId}/${what}`, body, { headers: idempotency() });

describe('Settings → Staff of a location (FEAT-015)', () => {
  it('lists the location staff and head office; the roles and permissions the caller may give', async () => {
    const host = await person('host', 'Hanna Host');
    const hq = await person('organisation_admin', 'Olaf Owner', { organisationId: org.organisationId });
    const browser = await signIn(app, manager.email);
    const list = StaffList.parse((await browser.send('get', base())).body);
    const mine = list.items.find((m) => m.membershipId === host.membershipId)!;
    expect(mine).toMatchObject({ name: 'Hanna Host', scope: 'location', editable: true, different: 0 });
    expect(mine.permissions.sort()).toEqual(mine.roleDefaults.sort());
    // Head office is shown, never changed here; one's own membership neither.
    expect(list.items.find((m) => m.membershipId === hq.membershipId)).toMatchObject({
      scope: 'organisation',
      editable: false,
    });
    expect(list.items.find((m) => m.membershipId === manager.membershipId)!.editable).toBe(false);
    // A location manager gives no role above their own, and no permission they lack.
    expect(list.roles.map((r) => r.key)).toContain('host');
    expect(list.roles.map((r) => r.key)).not.toContain('organisation_admin');
    expect(list.grantable).toContain('report.read');
    expect(list.grantable).not.toContain('reservation.group_manage');

    const floor = await person('floor_staff', 'Femke Floor');
    expect((await (await signIn(app, floor.email)).send('get', base())).status).toBe(403);
    expect((await browser.send('get', base(other))).status).toBe(404);
  });

  it('AC-1: a floor staff member with "view reports" added opens Reports; another does not', async () => {
    const one = await person('floor_staff', 'Fleur One');
    const two = await person('floor_staff', 'Fenna Two');
    const oneBrowser = await signIn(app, one.email);
    const twoBrowser = await signIn(app, two.email);
    expect((await oneBrowser.send('get', probe('report.read'))).status).toBe(403);

    const browser = await signIn(app, manager.email, { stepUp: true });
    const changed = await put(browser, one.membershipId, 'permissions', {
      version: 1,
      overrides: [{ permission: 'report.read', granted: true }],
    });
    expect(changed.status).toBe(200);
    expect(StaffMember.parse(changed.body)).toMatchObject({
      different: 1,
      version: 2,
      overrides: [{ permission: 'report.read', granted: true, redundant: false }],
    });
    // The next request of the person uses it: no new sign-in.
    expect((await oneBrowser.send('get', probe('report.read'))).status).toBe(200);
    const me = (await oneBrowser.send('get', '/me')).body as { memberships: { permissions: string[] }[] };
    expect(me.memberships[0]!.permissions).toContain('report.read');
    expect((await twoBrowser.send('get', probe('report.read'))).status).toBe(403);
  });

  it('AC-2 and AC-3: a removed permission is refused by the API; back to the default restores it', async () => {
    const host = await person('host', 'Hidde Host');
    const hostBrowser = await signIn(app, host.email);
    expect((await hostBrowser.send('get', probe('reservation.cancel'))).status).toBe(200);
    const browser = await signIn(app, manager.email, { stepUp: true });
    expect(
      (
        await put(browser, host.membershipId, 'permissions', {
          version: 1,
          overrides: [
            { permission: 'reservation.cancel', granted: false },
            { permission: 'guest.export', granted: true },
            // The same as the role: no override, "follows the role".
            { permission: 'reservation.read', granted: true },
          ],
        })
      ).status,
    ).toBe(200);
    expect((await hostBrowser.send('get', probe('reservation.cancel'))).status).toBe(403);
    expect((await hostBrowser.send('get', probe('guest.export'))).status).toBe(200);
    expect((await memberOf(browser, host.membershipId)).different).toBe(2);

    const reset = await put(browser, host.membershipId, 'permissions', { version: 2, overrides: [] });
    expect(StaffMember.parse(reset.body)).toMatchObject({ different: 0, overrides: [] });
    expect((await hostBrowser.send('get', probe('reservation.cancel'))).status).toBe(200);
    expect((await hostBrowser.send('get', probe('guest.export'))).status).toBe(403);
    // A stale version is refused.
    expect(errorOf(await put(browser, host.membershipId, 'permissions', { version: 2, overrides: [] })).code).toBe(
      'STALE_VERSION',
    );
  });

  it('AC-4: a manager cannot grant a permission they do not hold, nor change themselves or head office', async () => {
    const shiftLead = await person('reservation_manager', 'Ruben Lead');
    const host = await person('host', 'Hester Host');
    const lead = await signIn(app, shiftLead.email, { stepUp: true });
    // A reservation manager has no user.manage at all.
    expect((await put(lead, host.membershipId, 'permissions', { version: 1, overrides: [] })).status).toBe(403);

    const browser = await signIn(app, manager.email, { stepUp: true });
    const tooMuch = await put(browser, host.membershipId, 'permissions', {
      version: 1,
      overrides: [{ permission: 'reservation.group_manage', granted: true }],
    });
    expect(tooMuch.status).toBe(422);
    expect(errorOf(await put(browser, manager.membershipId, 'permissions', { version: 1, overrides: [] })).code).toBe(
      'OWN_PERMISSIONS',
    );
    const hq = await person('organisation_admin', 'Henk HQ', { organisationId: org.organisationId });
    expect((await put(browser, hq.membershipId, 'permissions', { version: 1, overrides: [] })).status).toBe(404);

    // A location manager whose own audit.read is removed cannot give it to someone else.
    const second = await person('location_manager', 'Lotte Second');
    await put(browser, second.membershipId, 'permissions', {
      version: 1,
      overrides: [{ permission: 'audit.read', granted: false }],
    });
    const secondBrowser = await signIn(app, second.email, { stepUp: true });
    const refused = await put(secondBrowser, host.membershipId, 'permissions', {
      version: 1,
      overrides: [{ permission: 'audit.read', granted: true }],
    });
    expect(errorOf(refused).code).toBe('PERMISSION_NOT_GRANTABLE');
    // And a host (whose role holds no audit.read) is now above that manager: not editable by them.
    expect(errorOf(await put(secondBrowser, manager.membershipId, 'role', { version: 1, roleKey: 'host' })).code).toBe(
      'ROLE_NOT_GRANTABLE',
    );
  });

  it('Floor Staff are never granted change or cancel (decision B3; DR-133), also not in the database', async () => {
    const floor = await person('floor_staff', 'Fiep Floor');
    const browser = await signIn(app, manager.email, { stepUp: true });
    const refused = await put(browser, floor.membershipId, 'permissions', {
      version: 1,
      overrides: [{ permission: 'reservation.modify', granted: true }],
    });
    expect(refused.status).toBe(422);
    expect(errorOf(refused).details?.[0]).toMatchObject({ code: 'not_overridable' });
    await expect(
      owner.query(
        `INSERT INTO staff_permission_override (organisation_id, membership_id, permission_key, granted)
         VALUES ($1, $2, 'reservation.cancel', true)`,
        [org.organisationId, floor.membershipId],
      ),
    ).rejects.toThrow(/never granted/);
    await expect(
      owner.query(
        `INSERT INTO staff_permission_override (organisation_id, membership_id, permission_key, granted)
         VALUES ($1, $2, 'trial.convert', true)`,
        [org.organisationId, floor.membershipId],
      ),
    ).rejects.toThrow(/staff_permission_override_key_check/);
  });

  it('a role change keeps the overrides, names the redundant ones and drops what the new role forbids', async () => {
    const host = await person('host', 'Henny Host');
    const browser = await signIn(app, manager.email, { stepUp: true });
    await put(browser, host.membershipId, 'permissions', {
      version: 1,
      overrides: [
        { permission: 'capacity.modify', granted: true },
        { permission: 'guest.export', granted: true },
      ],
    });
    const lead = StaffMember.parse(
      (await put(browser, host.membershipId, 'role', { version: 2, roleKey: 'reservation_manager' })).body,
    );
    expect(lead.role.key).toBe('reservation_manager');
    // capacity.modify is in the new role: the override is redundant; guest.export still differs.
    expect(lead.overrides).toEqual(
      expect.arrayContaining([
        { permission: 'capacity.modify', granted: true, redundant: true },
        { permission: 'guest.export', granted: true, redundant: false },
      ]),
    );
    expect(lead.different).toBe(1);

    // To Floor Staff: a granted change permission cannot stay.
    const host2 = await person('host', 'Hilde Host');
    await put(browser, host2.membershipId, 'role', { version: 1, roleKey: 'reservation_manager' });
    const asFloor = StaffMember.parse(
      (await put(browser, host2.membershipId, 'role', { version: 2, roleKey: 'floor_staff' })).body,
    );
    expect(asFloor.permissions).not.toContain('reservation.modify');
    // An organisation-wide role is never given at a location (role_scope).
    expect((await put(browser, host2.membershipId, 'role', { version: 3, roleKey: 'organisation_admin' })).status).toBe(
      422,
    );
  });

  it('AC-5: every change is audited with who, the permission and the old and new value; step-up is required', async () => {
    const host = await person('host', 'Hugo Host');
    const plain = await signIn(app, manager.email);
    expect(errorOf(await put(plain, host.membershipId, 'permissions', { version: 1, overrides: [] })).code).toBe(
      'STEP_UP_REQUIRED',
    );
    const browser = await signIn(app, manager.email, { stepUp: true });
    await put(browser, host.membershipId, 'permissions', {
      version: 1,
      overrides: [
        { permission: 'report.read', granted: false },
        { permission: 'guest.merge', granted: true },
      ],
    });
    await put(browser, host.membershipId, 'role', { version: 2, roleKey: 'reservation_manager' });
    const { rows } = await owner.query<{ action: string; actor_id: string; before: unknown; after: unknown }>(
      `SELECT action, actor_id, before_json AS before, after_json AS after FROM audit_event
       WHERE entity_id = $1 ORDER BY occurred_at, id`,
      [host.membershipId],
    );
    const changes = rows.filter((r) => r.action === 'auth.permission_changed');
    expect(changes).toHaveLength(2);
    expect(changes.every((r) => r.actor_id === manager.id)).toBe(true);
    expect(changes.map((r) => r.after)).toEqual(
      expect.arrayContaining([
        { permission: 'report.read', override: false, holds: false },
        { permission: 'guest.merge', override: true, holds: true },
      ]),
    );
    expect(changes.find((r) => (r.before as { permission: string }).permission === 'report.read')!.before).toEqual({
      permission: 'report.read',
      override: null,
      holds: true,
    });
    expect(rows.find((r) => r.action === 'auth.role_changed')).toMatchObject({
      before: { role: 'host' },
      after: { role: 'reservation_manager', redundant: [], dropped: [] },
    });
  });
});

// FEAT-024 P11 (prototype v48 `staffToggle`, "Resend PIN"; register DR-161 ah, c).
describe('Settings → Staff: access switch and a new PIN (FEAT-024 P11)', () => {
  const send = (browser: Awaited<ReturnType<typeof signIn>>, method: 'put' | 'post', path: string, body: object) =>
    browser.send(method, `${base()}/${path}`, body, { headers: idempotency() });

  it('switching access off ends the person’s sessions and grants nothing; on again restores it', async () => {
    const host = await person('host', 'Sven Suspend');
    const hostBrowser = await signIn(app, host.email);
    expect((await hostBrowser.send('get', probe('reservation.read'))).status).toBe(200);
    const browser = await signIn(app, manager.email, { stepUp: true });

    const off = await send(browser, 'put', `${host.membershipId}/active`, { active: false, version: 1 });
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    expect(StaffMember.parse(off.body)).toMatchObject({ status: 'suspended', version: 2 });
    // No access any more: a session on this organisation ends (401), any other is out of scope (404).
    expect([401, 404]).toContain((await hostBrowser.send('get', probe('reservation.read'))).status);
    // A fresh sign-in has no access at this location either.
    const again = await signIn(app, host.email);
    expect((await again.send('get', probe('reservation.read'))).status).toBe(404);

    const stale = await send(browser, 'put', `${host.membershipId}/active`, { active: true, version: 1 });
    expect(stale.status).toBe(409);
    const on = await send(browser, 'put', `${host.membershipId}/active`, { active: true, version: 2 });
    expect(StaffMember.parse(on.body)).toMatchObject({ status: 'active', version: 3 });
    expect((await (await signIn(app, host.email)).send('get', probe('reservation.read'))).status).toBe(200);

    const { rows } = await owner.query(
      `SELECT action, after_json FROM audit_event WHERE entity_id = $1 AND action LIKE 'auth.membership_%' ORDER BY occurred_at, id`,
      [host.membershipId],
    );
    expect(rows.map((r) => r.action)).toEqual(['auth.membership_suspended', 'auth.membership_resumed']);
    expect(rows[0].after_json).toMatchObject({ status: 'suspended' });
    expect(typeof (rows[0].after_json as { sessionsEnded: number }).sessionsEnded).toBe('number');
  });

  it('refuses one’s own membership, needs the step-up and leaves floor staff out', async () => {
    const browser = await signIn(app, manager.email, { stepUp: true });
    const own = await send(browser, 'put', `${manager.membershipId}/active`, { active: false, version: 1 });
    expect(own.status).toBe(403);
    expect(errorOf(own).code).toBe('OWN_PERMISSIONS');
    const host = await person('host', 'Noor Nostep');
    const plain = await signIn(app, manager.email);
    expect((await send(plain, 'put', `${host.membershipId}/active`, { active: false, version: 1 })).status).toBe(403);
    const floor = await person('floor_staff', 'Fay Floor');
    const floorBrowser = await signIn(app, floor.email, { stepUp: true });
    expect((await send(floorBrowser, 'post', `${host.membershipId}/pin`, { version: 1 })).status).toBe(403);
  });

  it('a new PIN is answered once, stored hashed, audited without the PIN', async () => {
    const host = await person('host', 'Pien Pin');
    const browser = await signIn(app, manager.email, { stepUp: true });
    expect((await memberOf(browser, host.membershipId)).hasPin).toBe(false);
    const res = await send(browser, 'post', `${host.membershipId}/pin`, { version: 1 });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const { pin, member } = res.body as { pin: string; member: StaffMember };
    expect(pin).toMatch(/^\d{6}$/);
    expect(StaffMember.parse(member)).toMatchObject({ hasPin: true, version: 2 });
    const stored = await owner.query(`SELECT pin_hash FROM staff_pin WHERE user_id = $1`, [host.id]);
    expect(stored.rows[0].pin_hash).toMatch(/^\$argon2id\$/);
    expect(stored.rows[0].pin_hash).not.toContain(pin);
    const audit = await owner.query(
      `SELECT before_json, after_json FROM audit_event WHERE action = 'auth.pin_reset' AND entity_id = $1`,
      [host.membershipId],
    );
    expect(audit.rows).toHaveLength(1);
    expect(JSON.stringify(audit.rows[0])).not.toContain(pin);
  });

  it('no PIN for a suspended person or one who also works for another organisation', async () => {
    const browser = await signIn(app, manager.email, { stepUp: true });
    const host = await person('host', 'Sara Slaap');
    await send(browser, 'put', `${host.membershipId}/active`, { active: false, version: 1 });
    const suspended = await send(browser, 'post', `${host.membershipId}/pin`, { version: 2 });
    expect(suspended.status).toBe(422);
    expect(errorOf(suspended).code).toBe('STAFF_NOT_ACTIVE');

    const shared = await person('host', 'Dirk Dubbel');
    await grant(app, shared.id, other, 'host');
    const refused = await send(browser, 'post', `${shared.membershipId}/pin`, { version: 1 });
    expect(refused.status).toBe(409);
    expect(errorOf(refused).code).toBe('PIN_SHARED');
  });
});
