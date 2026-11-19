import type { INestApplication } from '@nestjs/common';
import { ImportJob } from '@guestit/contracts';
import { createDatabase, type Database, memoryObjectStore } from '@guestit/backend';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ImportCommitService } from '../../src/modules/import/import-commit.service';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { getJob, readyJob, seedResolutionGuests, sendCommit, sendResume, sendRollback } from './imports-setup';

// Block B25: the server decides (AUTHORIZATION-MATRIX.md; DR-103).
//   - commit, resume, rollback and the report need import.execute
//     (Organisation Admin, Location Manager); Host, Floor Staff and Read Only
//     get 403;
//   - a commit that carries out a merge needs guest.merge as well: a role
//     that may import but not merge gets 403 and nothing starts;
//   - no session 401; writes need an Idempotency-Key and the CSRF token;
//   - the rollback reason is required; error answers and the report carry no
//     value from the file.

type Browser = Restaurant['admin'];
let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
let commits: ImportCommitService;
const store = memoryObjectStore();
const clock = new FakeClock(new Date('2026-09-24T10:00:00Z'));
const people = {} as Record<'manager' | 'host' | 'floor' | 'readOnly' | 'importer', Browser>;
let counter = 0;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, imports: { store } });
  commits = app.get(ImportCommitService);
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  worker = createDatabase(tdb.appUrl, { maxConnections: 2 });
}, 180_000);

afterAll(async () => {
  await worker?.destroy();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

/** A restaurant of its own with the people of every role, and the fixture ready to commit. */
async function prepared() {
  counter += 1;
  const r = await restaurant(app, `commit-sec-${counter}`);
  const guests = await seedResolutionGuests(owner, r);
  const { rows } = await owner.query<{ id: string }>(
    `INSERT INTO role (organisation_id, key, name, scope_type, system)
     VALUES ($1, 'importer', 'Importer', 'location', false) RETURNING id`,
    [r.scope.organisationId],
  );
  await owner.query(
    `INSERT INTO role_permission (role_id, permission_key)
     SELECT $1, unnest(ARRAY['reservation.read', 'location.read', 'guest.read', 'import.execute'])`,
    [rows[0]!.id],
  );
  for (const [who, role] of [
    ['manager', 'location_manager'],
    ['host', 'host'],
    ['floor', 'floor_staff'],
    ['readOnly', 'read_only'],
    ['importer', 'importer'],
  ] as const) {
    const user = await createStaff(app);
    await grant(app, user.id, r.scope, role);
    people[who] = await signIn(app, user.email);
  }
  const job = await readyJob({ db: worker, store, now: () => clock.now() }, r, guests);
  return { r, job };
}

describe('commit and rollback permissions (block B25)', () => {
  it('a Location Manager commits, reads the report and rolls back', async () => {
    const { r, job } = await prepared();
    const res = await sendCommit(r, job, {}, people.manager);
    expect(res.status, JSON.stringify(res.body)).toBe(202);
    expect(await commits.runCommit(r.scope, job.id)).toBe('committed');
    expect((await people.manager.send('get', r.path(`/imports/${job.id}/report`))).status).toBe(200);
    const rolled = await sendRollback(r, await getJob(r, job.id), 'Test', people.manager);
    expect(rolled.status, JSON.stringify(rolled.body)).toBe(202);
    const { rows } = await owner.query(`SELECT committed_by, rolled_back_by FROM import_job WHERE id = $1`, [job.id]);
    expect(rows[0].committed_by).toBe(rows[0].rolled_back_by);
  });

  it('a commit that carries out a merge needs guest.merge; nothing starts without it', async () => {
    const { r, job } = await prepared();
    const res = await sendCommit(r, job, {}, people.importer);
    expect([res.status, errorOf(res).code]).toEqual([403, 'FORBIDDEN']);
    const after = await getJob(r, job.id);
    expect([after.status, after.version]).toEqual(['validated', job.version]);
  });

  it.each(['host', 'floor', 'readOnly'] as const)(
    '%s cannot commit, resume, roll back or read the report (403)',
    async (who) => {
      const { r, job } = await prepared();
      const browser = people[who];
      expect((await sendCommit(r, job, {}, browser)).status).toBe(403);
      expect((await sendResume(r, job, browser)).status).toBe(403);
      expect((await sendRollback(r, job, 'Test', browser)).status).toBe(403);
      expect((await browser.send('get', r.path(`/imports/${job.id}/report`))).status).toBe(403);
      expect((await browser.send('get', r.path(`/imports/${job.id}/report?format=csv`))).status).toBe(403);
    },
  );

  it('no session is 401; writes need an Idempotency-Key and the CSRF token; a reason is required', async () => {
    const { r, job } = await prepared();
    const server = () => request(app.getHttpServer());
    for (const path of ['commit', 'resume', 'rollback']) {
      const res = await server()
        .post(r.path(`/imports/${job.id}/${path}`))
        .set(idempotency())
        .send({ version: job.version, reason: 'x' });
      expect(res.status, path).toBe(401);
    }
    expect((await server().get(r.path(`/imports/${job.id}/report`))).status).toBe(401);
    const noKey = await r.admin.send('post', r.path(`/imports/${job.id}/commit`), { version: job.version });
    expect([noKey.status, errorOf(noKey).code]).toEqual([400, 'IDEMPOTENCY_KEY_REQUIRED']);
    const noCsrf = await r.admin.send(
      'post',
      r.path(`/imports/${job.id}/commit`),
      { version: job.version },
      { csrf: null, headers: idempotency() },
    );
    expect([noCsrf.status, errorOf(noCsrf).code]).toEqual([403, 'CSRF_INVALID']);
    const unknown = await r.admin.send(
      'post',
      r.path(`/imports/${job.id}/commit`),
      { version: job.version, confirmDuplicate: true, force: true },
      { headers: idempotency() },
    );
    expect(unknown.status).toBe(422);
    const blank = await sendRollback(r, job, '   ');
    expect(blank.status).toBe(422);
    // Nothing of the refused requests changed the job.
    expect(ImportJob.parse((await r.admin.send('get', r.path(`/imports/${job.id}`))).body).version).toBe(job.version);
  });

  it('the committed reservations and the audit carry no value the file did not need there; errors echo nothing', async () => {
    const { r, job } = await prepared();
    await sendCommit(r, job);
    expect(await commits.runCommit(r.scope, job.id)).toBe('committed');
    // The audit of the import job names counts and statuses, never a guest's data.
    const { rows } = await owner.query<{ after_json: unknown }>(
      `SELECT after_json FROM audit_event WHERE entity_id = $1 AND action LIKE 'import.%'`,
      [job.id],
    );
    expect(JSON.stringify(rows)).not.toMatch(/example\.test|Anna|\+316/);
    const res = await r.admin.send(
      'post',
      r.path(`/imports/${job.id}/rollback`),
      { version: 999, reason: 'anna@example.test' },
      { headers: idempotency() },
    );
    expect([res.status, errorOf(res).code]).toEqual([409, 'STALE_VERSION']);
    expect(JSON.stringify(res.body)).not.toContain('anna');
  });
});
