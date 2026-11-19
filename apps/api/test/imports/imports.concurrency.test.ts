import type { INestApplication } from '@nestjs/common';
import { ImportJob } from '@guestit/contracts';
import { createDatabase, type Database, memoryObjectStore } from '@guestit/backend';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { analysed, runAnalysis, uploaded } from './imports-setup';

// Block B23: races on one import job. Two analysis requests at once queue
// one analysis; two mapping saves on the same version keep one (the other
// is 409 STALE_VERSION); an analysis finishing while a mapping is saved
// never mixes the two — every mapping version is complete.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
let r: Restaurant;
const store = memoryObjectStore();
const clock = new FakeClock(new Date('2026-09-24T10:00:00Z'));

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, imports: { store }, maxConnections: 8 });
  r = await restaurant(app, 'imports-race');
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

const analyze = (job: ImportJob) =>
  r.admin.send('post', r.path(`/imports/${job.id}/analyze`), { version: job.version }, { headers: idempotency() });
const map = (job: ImportJob, targetField: string) =>
  r.admin.send(
    'post',
    r.path(`/imports/${job.id}/map`),
    { version: job.version, mappings: [{ sourceColumn: 'Naam', targetField }] },
    { headers: idempotency() },
  );

describe('import races', () => {
  it('two analysis requests at once: one is queued, the other is refused; one job in the queue', async () => {
    const job = await uploaded(r, 'reservations-semicolon.csv');
    const answers = await Promise.all([analyze(job), analyze(job), analyze(job)]);
    expect(answers.map((res) => res.status).sort()).toEqual([202, 409, 409]);
    const { rows } = await owner.query(
      `SELECT count(*)::int AS n FROM pgboss.job WHERE name = 'import.analyze' AND data->'payload'->>'importJobId' = $1`,
      [job.id],
    );
    expect(rows[0].n).toBe(1);
  });

  it('two mapping saves on the same version: one wins, one is STALE_VERSION', async () => {
    const job = await analysed({ db: worker, store, ai: null }, r, 'reservations-semicolon.csv');
    const answers = await Promise.all([map(job, 'guest.name'), map(job, 'guest.notes')]);
    expect(answers.map((res) => res.status).sort()).toEqual([200, 409]);
    const { rows } = await owner.query<{ mapping_version: number; n: number }>(
      'SELECT mapping_version, count(*)::int AS n FROM import_mapping WHERE import_job_id = $1 GROUP BY mapping_version',
      [job.id],
    );
    expect(rows).toEqual([{ mapping_version: 1, n: 10 }]);
  });

  it('the same analysis run twice (a redelivered job) stores one proposal', async () => {
    const job = await uploaded(r, 'reservations.xml');
    expect((await analyze(job)).status).toBe(202);
    const outcomes = await Promise.all([
      runAnalysis({ db: worker, store, ai: null }, r, job.id),
      runAnalysis({ db: worker, store, ai: null }, r, job.id),
    ]);
    expect(outcomes.filter((o) => o === 'analyzed')).toHaveLength(1);
    const { rows } = await owner.query(
      "SELECT count(*)::int AS n FROM audit_event WHERE entity_id = $1 AND action = 'import.analyzed'",
      [job.id],
    );
    expect(rows[0].n).toBe(1);
  });
});
