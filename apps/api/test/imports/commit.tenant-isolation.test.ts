import type { INestApplication } from '@nestjs/common';
import type { ImportJob } from '@guestit/contracts';
import { createDatabase, type Database, memoryObjectStore } from '@guestit/backend';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ImportCommitService } from '../../src/modules/import/import-commit.service';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { getJob, readyJob, requestCommit, seedResolutionGuests } from './imports-setup';

// Block B25: the commit stays inside its tenant (three locks). B cannot
// commit, resume, roll back or read the report of A's import (404, through
// either URL); a commit job carrying B's scope finds nothing of A and writes
// nothing; A's commit writes only A's guests and reservations — B's guests
// with the same email and phone stay as they were; and row-level security
// hides A's provenance from B's context, which the application cannot delete.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
let commits: ImportCommitService;
let a: Restaurant;
let b: Restaurant;
let aJob: ImportJob;
let bGuestsBefore: unknown[];
const store = memoryObjectStore();
const clock = new FakeClock(new Date('2026-09-24T10:00:00Z'));
const deps = () => ({ db: worker, store, now: () => clock.now() });

const guestsOf = async (r: Restaurant) =>
  (
    await owner.query(
      `SELECT id, name, email, phone, notes, tags, version, archived_at FROM guest
        WHERE organisation_id = $1 ORDER BY id`,
      [r.scope.organisationId],
    )
  ).rows;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, imports: { store } });
  commits = app.get(ImportCommitService);
  a = await restaurant(app, 'commit-iso-a');
  b = await restaurant(app, 'commit-iso-b');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  worker = createDatabase(tdb.appUrl, { maxConnections: 2 });
  // Both have the profiles the fixture meets, with the same emails and phones.
  const aGuests = await seedResolutionGuests(owner, a);
  await seedResolutionGuests(owner, b);
  bGuestsBefore = await guestsOf(b);
  aJob = await readyJob(deps(), a, aGuests);
}, 180_000);

afterAll(async () => {
  await worker?.destroy();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('the commit across tenants (block B25)', () => {
  it('B cannot commit, resume, roll back or read the report of A’s import through either URL (404)', async () => {
    for (const base of [a.path(`/imports/${aJob.id}`), b.path(`/imports/${aJob.id}`)]) {
      for (const path of ['commit', 'resume', 'rollback']) {
        const res = await b.admin.send(
          'post',
          `${base}/${path}`,
          { version: aJob.version, ...(path === 'rollback' ? { reason: 'x' } : {}) },
          { headers: idempotency() },
        );
        expect(res.status, `${base}/${path}`).toBe(404);
      }
      expect((await b.admin.send('get', `${base}/report`)).status).toBe(404);
      expect((await b.admin.send('get', `${base}/report?format=csv`)).status).toBe(404);
    }
    expect((await getJob(a, aJob.id)).status).toBe('validated');
  });

  it('a commit job carrying B’s scope finds nothing of A and writes nothing', async () => {
    const started = await requestCommit(a, aJob);
    expect(started.status).toBe('committing');
    await expect(commits.runCommit(b.scope, aJob.id)).rejects.toMatchObject({ status: 404 });
    const { rows } = await owner.query(
      `SELECT count(*)::int AS n FROM import_record WHERE import_job_id = $1 AND result IS NOT NULL`,
      [aJob.id],
    );
    expect(rows[0].n).toBe(0);
    expect((await owner.query(`SELECT count(*)::int AS n FROM provenance`)).rows[0].n).toBe(0);
  });

  it('A’s commit writes only A’s guests and reservations; B’s profiles stay as they were', async () => {
    expect(await commits.runCommit(a.scope, aJob.id)).toBe('committed');
    expect(await guestsOf(b)).toEqual(bGuestsBefore);
    const reservations = await owner.query(
      `SELECT organisation_id, count(*)::int AS n FROM reservation WHERE source = 'import' GROUP BY organisation_id`,
    );
    expect(reservations.rows).toEqual([{ organisation_id: a.scope.organisationId, n: 12 }]);
    const provenance = await owner.query(`SELECT DISTINCT organisation_id FROM provenance`);
    expect(provenance.rows).toEqual([{ organisation_id: a.scope.organisationId }]);
    // Every guest A's import touched is A's.
    const { rows } = await owner.query(
      `SELECT count(*)::int AS n FROM import_record ir JOIN guest g ON g.id = ir.guest_id
        WHERE ir.import_job_id = $1 AND g.organisation_id <> $2`,
      [aJob.id, a.scope.organisationId],
    );
    expect(rows[0].n).toBe(0);
  });

  it('row-level security: in B’s context A’s provenance does not exist; the application cannot delete it', async () => {
    const appClient = new Client({ connectionString: tdb.appUrl });
    await appClient.connect();
    try {
      await appClient.query('BEGIN');
      await appClient.query("SELECT set_config('app.organisation_id', $1, true)", [b.scope.organisationId]);
      const { rows } = await appClient.query(`SELECT count(*)::int AS n FROM provenance WHERE organisation_id = $1`, [
        a.scope.organisationId,
      ]);
      expect(rows[0].n).toBe(0);
      await appClient.query('ROLLBACK');
      await appClient.query('BEGIN');
      await appClient.query("SELECT set_config('app.organisation_id', $1, true)", [a.scope.organisationId]);
      const own = await appClient.query(`SELECT count(*)::int AS n FROM provenance WHERE import_job_id = $1`, [
        aJob.id,
      ]);
      expect(own.rows[0].n).toBeGreaterThan(0);
      await expect(appClient.query('DELETE FROM provenance WHERE import_job_id = $1', [aJob.id])).rejects.toThrow(
        /permission denied/,
      );
      await appClient.query('ROLLBACK');
    } finally {
      await appClient.end();
    }
  });

  it('a rollback job carrying B’s scope finds nothing of A', async () => {
    const committed = await getJob(a, aJob.id);
    const res = await a.admin.send(
      'post',
      a.path(`/imports/${aJob.id}/rollback`),
      { version: committed.version, reason: 'Isolation test' },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(202);
    await expect(commits.runRollback(b.scope, aJob.id)).rejects.toMatchObject({ status: 404 });
    const { rows } = await owner.query(
      `SELECT count(*)::int AS n FROM provenance WHERE import_job_id = $1 AND rolled_back_at IS NOT NULL`,
      [aJob.id],
    );
    expect(rows[0].n).toBe(0);
    expect(await commits.runRollback(a.scope, aJob.id)).toBe('rolled_back');
    expect(await guestsOf(b)).toEqual(bGuestsBefore);
  });
});
