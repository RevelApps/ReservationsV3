import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { grantPlatformAdmin, PlatformAdminError, revokePlatformAdmin } from '../../src/admin-cli/platform-admin';
import { createDatabase, type Database } from '../../src/database/database';
import { createStaff } from '../support/auth-client';
import { signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B26 (register DR-110): `npm run admin:grant` / `admin:revoke` give and
// take Guestit Admin rights with the migration connection, each change audited
// in the platform audit trail; the application role cannot do it.

const MINUTE = 60_000;
let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let migration: Database;
const clock = new FakeClock();

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  migration = createDatabase(tdb.migrationUrl, { maxConnections: 2 });
}, 180_000);

afterAll(async () => {
  await migration?.destroy();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

const command = (email: string, reason = 'launch: first Guestit Admin') => ({
  email,
  operator: 'Release operator',
  reason,
  now: new Date(clock.now().getTime() - MINUTE),
});

const audit = async (action: string, userId: string) =>
  (
    await owner.query<{ actor_type: string; reason: string; after_json: Record<string, unknown> }>(
      `SELECT actor_type, reason, after_json FROM platform_audit_event
        WHERE action = $1 AND after_json->>'userId' = $2`,
      [action, userId],
    )
  ).rows;

describe('Guestit Admin grant and revoke (block B26; DR-110)', () => {
  it('a granted account can use the Guestit Admin console; the grant is audited; granting again changes nothing', async () => {
    const user = await createStaff(app);
    const before = await signIn(app, user.email, { stepUp: false });
    expect((await before.send('get', '/admin/organisations')).status).toBe(404);

    const granted = await grantPlatformAdmin(migration, command(user.email));
    expect(granted).toMatchObject({ result: 'granted', userId: user.id });
    const browser = await signIn(app, user.email, { stepUp: false });
    expect((await browser.send('get', '/admin/organisations')).status).toBe(200);
    expect(await audit('platform.admin_granted', user.id)).toEqual([
      {
        actor_type: 'system',
        reason: 'launch: first Guestit Admin',
        after_json: { userId: user.id, role: 'platform_admin', operator: 'Release operator' },
      },
    ]);

    expect(await grantPlatformAdmin(migration, command(user.email))).toMatchObject({
      result: 'already_admin',
      membershipId: granted.membershipId,
    });
    expect(await audit('platform.admin_granted', user.id)).toHaveLength(1);
  });

  it('refuses an unknown account, a missing reason or operator — nothing is written', async () => {
    const user = await createStaff(app);
    const rows = async () => Number((await owner.query('SELECT count(*) FROM platform_membership')).rows[0].count);
    const start = await rows();
    for (const [input, code] of [
      [command('nobody@test.invalid'), 'USER_NOT_FOUND'],
      [command(user.email, 'short'), 'REASON_REQUIRED'],
      [{ ...command(user.email), operator: '' }, 'OPERATOR_REQUIRED'],
    ] as const) {
      await expect(grantPlatformAdmin(migration, input)).rejects.toMatchObject({ code });
    }
    expect(await rows()).toBe(start);
  });

  it('revoking ends the console access and is audited; the last Guestit Admin cannot be revoked', async () => {
    const first = await createStaff(app);
    const second = await createStaff(app);
    await grantPlatformAdmin(migration, command(first.email));
    await grantPlatformAdmin(migration, command(second.email));

    const browser = await signIn(app, second.email, { stepUp: false });
    expect((await browser.send('get', '/admin/organisations')).status).toBe(200);
    expect(await revokePlatformAdmin(migration, command(second.email, 'left the company'))).toMatchObject({
      result: 'revoked',
    });
    // The open session loses the console at once: permissions are read on every request.
    expect((await browser.send('get', '/admin/organisations')).status).toBe(404);
    expect(await audit('platform.admin_revoked', second.id)).toHaveLength(1);
    expect(await revokePlatformAdmin(migration, command(second.email, 'left the company'))).toMatchObject({
      result: 'not_admin',
    });

    // Revoke every other admin of this test database, then the last one is refused.
    const { rows } = await owner.query<{ email: string }>(
      `SELECT u.email FROM platform_membership m JOIN user_ u ON u.id = m.user_id JOIN role r ON r.id = m.role_id
        WHERE r.key = 'platform_admin' AND m.revoked_at IS NULL AND u.id <> $1`,
      [first.id],
    );
    for (const { email } of rows) await revokePlatformAdmin(migration, command(email, 'test: leave one admin'));
    await expect(revokePlatformAdmin(migration, command(first.email, 'test: the last admin'))).rejects.toBeInstanceOf(
      PlatformAdminError,
    );
    const browserFirst = await signIn(app, first.email, { stepUp: false });
    expect((await browserFirst.send('get', '/admin/organisations')).status).toBe(200);
  });

  it('the application role cannot write a platform membership', async () => {
    const user = await createStaff(app);
    const appDb = createDatabase(tdb.appUrl, { maxConnections: 1 });
    try {
      await expect(grantPlatformAdmin(appDb, command(user.email))).rejects.toThrow(/permission denied/);
    } finally {
      await appDb.destroy();
    }
  });
});
