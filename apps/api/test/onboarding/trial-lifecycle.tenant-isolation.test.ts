import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { errorOf } from '../support/auth-client';
import { idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp, TestCaptcha } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { download, unzip } from '../support/zip-reader';

// Block B28b: the trial lifecycle is per organisation. One organisation's
// read-only state never locks another; its export holds only its own rows
// (row-level security in the export's tenant transaction) and another
// organisation's export is 404.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let a: Restaurant;
let b: Restaurant;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({
    url: tdb.appUrl,
    memberships: false,
    clock: new FakeClock(new Date('2026-09-20T10:00:00.000Z')),
    captcha: new TestCaptcha(),
  });
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  a = await restaurant(app, 'iso-trial-a');
  b = await restaurant(app, 'iso-trial-b');
  await owner.query(
    `UPDATE trial_state SET state = 'read_only', verified_at = '2026-08-01', trial_ends_at = '2026-08-31',
       grace_ends_at = '2026-09-07', deletion_due_at = '2026-12-06' WHERE organisation_id = $1`,
    [a.scope.organisationId],
  );
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

const emailOf = async (userId: string) =>
  (await owner.query<{ email: string }>('SELECT email FROM user_ WHERE id = $1', [userId])).rows[0]!.email;

describe('trial lifecycle across tenants', () => {
  it('a read-only organisation never locks another one', async () => {
    const locked = await a.admin.send(
      'post',
      a.path('/zones'),
      { name: 'X', sortOrder: 3 },
      { headers: idempotency() },
    );
    expect(errorOf(locked).code).toBe('TRIAL_READ_ONLY');
    const open = await b.admin.send('post', b.path('/zones'), { name: 'X', sortOrder: 3 }, { headers: idempotency() });
    expect(open.status).toBe(201);
  });

  it('an export holds only its own organisation; another organisation’s export is 404', async () => {
    const adminA = await signIn(app, await emailOf(a.adminId), { stepUp: true });
    const res = await download(app, adminA, `/orgs/${a.scope.organisationId}/export`);
    expect(res.status).toBe(200);
    const files = unzip(res.body as Buffer);
    const all = [...files.values()].join('\n');
    expect(all).toContain(a.scope.organisationId);
    expect(all).not.toContain(b.scope.organisationId);
    expect(all).not.toContain('Restaurant iso-trial-b');
    expect((await adminA.send('get', `/orgs/${b.scope.organisationId}/export`)).status).toBe(404);
  });
});
