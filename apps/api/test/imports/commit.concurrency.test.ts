import type { INestApplication } from '@nestjs/common';
import type { ImportJob } from '@guestit/contracts';
import { createDatabase, type Database, memoryObjectStore } from '@guestit/backend';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiError } from '../../src/common/api-error';
import { ImportCommitService } from '../../src/modules/import/import-commit.service';
import { booking, restaurant, type Restaurant } from '../capacity/capacity-setup';
import { errorOf } from '../support/auth-client';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { getJob, readyJob, requestCommit, seedResolutionGuests, sendCommit, sendRollback } from './imports-setup';

// Block B25: races on one import (CONCURRENCY-AND-TIME.md). Two commit
// requests at once start one commit (the other 409); two runners working the
// same commit job write every row once — the job lock serialises the
// batches and the per-row result is the marker; a staff booking racing the
// import for the same table never double-books it: one of the two gets the
// table, the other is refused (staff) or follows the dry-run choice
// (import); a rollback request racing a second one starts one rollback.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
let commits: ImportCommitService;
let counter = 0;
const store = memoryObjectStore();
const clock = new FakeClock(new Date('2026-09-24T10:00:00Z'));
const deps = () => ({ db: worker, store, now: () => clock.now() });

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, imports: { store }, maxConnections: 12 });
  commits = app.get(ImportCommitService);
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  worker = createDatabase(tdb.appUrl, { maxConnections: 4 });
}, 180_000);

afterAll(async () => {
  await worker?.destroy();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

async function prepared(): Promise<{ r: Restaurant; job: ImportJob }> {
  counter += 1;
  const r = await restaurant(app, `commit-race-${counter}`);
  const guests = await seedResolutionGuests(owner, r);
  return { r, job: await readyJob(deps(), r, guests) };
}

const count = async (sql: string, params: unknown[]) => (await owner.query<{ n: number }>(sql, params)).rows[0]!.n;

/** Pairs of active occupancies of one table that overlap: always zero. */
const doubleBooked = (tableId: string) =>
  count(
    `SELECT count(*)::int AS n FROM table_occupancy a JOIN table_occupancy b
       ON a.table_id = b.table_id AND a.assignment_id < b.assignment_id AND a.occupied && b.occupied
     JOIN table_assignment ta ON ta.id = a.assignment_id AND ta.active
     JOIN table_assignment tb ON tb.id = b.assignment_id AND tb.active
     WHERE a.table_id = $1`,
    [tableId],
  );

describe('races on the commit (block B25)', () => {
  it('two commit requests at once start one commit; the other is refused', async () => {
    const { r, job } = await prepared();
    const answers = await Promise.all([sendCommit(r, job), sendCommit(r, job), sendCommit(r, job)]);
    const statuses = answers.map((res) => res.status).sort();
    expect(statuses).toEqual([202, 409, 409]);
    for (const res of answers.filter((x) => x.status === 409)) {
      expect(['STALE_VERSION', 'IMPORT_COMMITTED']).toContain(errorOf(res).code);
    }
    expect(
      await count(`SELECT count(*)::int AS n FROM audit_event WHERE entity_id = $1 AND action = 'import.started'`, [
        job.id,
      ]),
    ).toBe(1);
    expect(
      await count(
        `SELECT count(*)::int AS n FROM pgboss.job WHERE name = 'import.commit' AND data->'payload'->>'importJobId' = $1`,
        [job.id],
      ),
    ).toBe(1);
  });

  it('two runners working the same commit job write every row once', async () => {
    const { r, job } = await prepared();
    await requestCommit(r, job);
    const outcomes = await Promise.all([
      commits.runCommit(r.scope, job.id, { batchSize: 3 }),
      commits.runCommit(r.scope, job.id, { batchSize: 3 }),
    ]);
    expect(outcomes).toContain('committed');
    const done = await getJob(r, job.id);
    expect(done.status).toBe('committed');
    expect(done.reconciliation!.differences).toBe(0);
    expect(
      await count(`SELECT count(*)::int AS n FROM reservation WHERE organisation_id = $1 AND source = 'import'`, [
        r.scope.organisationId,
      ]),
    ).toBe(12);
    expect(
      await count(
        `SELECT count(*)::int AS n FROM (SELECT import_record_id FROM provenance WHERE import_job_id = $1
           AND entity_type = 'reservation' GROUP BY import_record_id HAVING count(*) > 1) d`,
        [job.id],
      ),
    ).toBe(0);
  });

  it('a staff booking racing the import for the same table: never both on the table', async () => {
    const { r, job } = await prepared();
    await requestCommit(r, job);
    // R-1 is planned on K1, 14 October at 19:00. A host books K1 for the same evening while the import runs.
    const [imported, staff] = await Promise.allSettled([
      commits.runCommit(r.scope, job.id, { batchSize: 1 }),
      r.reservations.create(r.scope, booking({ date: '2026-10-14', time: '19:00', partySize: 2, seatId: r.k1.id }), {
        actorType: 'staff',
        actorId: r.adminId,
      }),
    ]);
    expect(imported).toMatchObject({ status: 'fulfilled', value: 'committed' });
    if (staff.status === 'rejected') {
      expect(staff.reason).toBeInstanceOf(ApiError);
      expect((staff.reason as ApiError).code).toBe('CAPACITY_CHANGED');
    }
    expect(await doubleBooked(r.k1.id)).toBe(0);
    // No row failed on the race: it either took the table or followed the dry-run choice (without a table).
    expect(
      await count(
        `SELECT count(*)::int AS n FROM import_record WHERE import_job_id = $1 AND result_code = 'unexpected_error'`,
        [job.id],
      ),
    ).toBe(0);
    expect((await getJob(r, job.id)).commit!.reservations.created).toBe(12);
  });

  it('two rollback requests at once start one rollback', async () => {
    const { r, job } = await prepared();
    await requestCommit(r, job);
    expect(await commits.runCommit(r.scope, job.id)).toBe('committed');
    const committed = await getJob(r, job.id);
    const answers = await Promise.all([sendRollback(r, committed, 'A'), sendRollback(r, committed, 'B')]);
    expect(answers.map((res) => res.status).sort()).toEqual([202, 409]);
    expect(
      await count(
        `SELECT count(*)::int AS n FROM audit_event WHERE entity_id = $1 AND action = 'import.rollback_started'`,
        [job.id],
      ),
    ).toBe(1);
    const outcomes = await Promise.all([
      commits.runRollback(r.scope, job.id, { batchSize: 4 }),
      commits.runRollback(r.scope, job.id, { batchSize: 4 }),
    ]);
    expect(outcomes).toContain('rolled_back');
    expect(
      await count(`SELECT count(*)::int AS n FROM provenance WHERE import_job_id = $1 AND rolled_back_at IS NULL`, [
        job.id,
      ]),
    ).toBe(0);
  });
});
