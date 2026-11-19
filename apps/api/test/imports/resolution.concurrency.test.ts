import type { INestApplication } from '@nestjs/common';
import type { ImportJob } from '@guestit/contracts';
import { createDatabase, type Database, memoryObjectStore } from '@guestit/backend';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import {
  exceptionsOf,
  fixture,
  getJob,
  requestAnalysis,
  requestDryRun,
  RESOLUTION_MAPPING,
  runAnalysis,
  runDryRun,
  saveMapping,
  seedResolutionGuests,
  sendDryRun,
  sendResolve,
  uploaded,
} from './imports-setup';

// Block B24: races on one import. Two dry-run requests at once queue one dry
// run; two decisions on the same version keep one (the other 409
// STALE_VERSION); a mapping saved while the dry run runs makes the finished
// dry run be discarded, never stored over the new mapping; two workers
// running the same dry run store it once.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
let r: Restaurant;
const store = memoryObjectStore();
const clock = new FakeClock(new Date('2026-09-24T10:00:00Z'));
const deps = () => ({ db: worker, store, now: () => clock.now() });

async function mapped(): Promise<ImportJob> {
  const job = await requestAnalysis(r, await uploaded(r, 'resolution.csv', fixture('resolution.csv')));
  await runAnalysis({ db: worker, store, ai: null }, r, job.id);
  return saveMapping(r, await getJob(r, job.id), RESOLUTION_MAPPING);
}

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, imports: { store }, maxConnections: 8 });
  r = await restaurant(app, 'resolution-race');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  worker = createDatabase(tdb.appUrl, { maxConnections: 4 });
  await seedResolutionGuests(owner, r);
}, 180_000);

afterAll(async () => {
  await worker?.destroy();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('dry-run races', () => {
  it('two dry-run requests at once: one is queued, the other is refused', async () => {
    const job = await mapped();
    const results = await Promise.all([sendDryRun(r, job), sendDryRun(r, job)]);
    expect(results.map((res) => res.status).sort()).toEqual([202, 409]);
    const { rows } = await owner.query(
      `SELECT count(*)::int AS n FROM pgboss.job WHERE name = 'import.dry-run' AND data->'payload'->>'importJobId' = $1`,
      [job.id],
    );
    expect(rows[0].n).toBe(1);
  });

  it('two workers running the same dry run store it once', async () => {
    const job = await requestDryRun(r, await mapped());
    const outcomes = await Promise.all([runDryRun(deps(), r, job.id), runDryRun(deps(), r, job.id)]);
    expect(outcomes.sort()).toEqual(['skipped', 'validated']);
    const { rows } = await owner.query(
      `SELECT count(*)::int AS n, max(run) AS run FROM import_record WHERE import_job_id = $1`,
      [job.id],
    );
    expect(rows[0]).toEqual({ n: 16, run: 1 });
  });

  it('two decisions on the same version: one is kept, the other is 409 STALE_VERSION', async () => {
    const job = await requestDryRun(r, await mapped());
    await runDryRun(deps(), r, job.id);
    const validated = await getJob(r, job.id);
    const exceptions = await exceptionsOf(r, job.id, '?cause=identity_ambiguous');
    const group = exceptions.items[0]!.group;
    const results = await Promise.all([
      sendResolve(r, validated, [{ kind: 'identity', group, resolution: 'new' }]),
      sendResolve(r, validated, [{ kind: 'identity', group, resolution: 'skip' }]),
    ]);
    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    const { rows } = await owner.query(
      `SELECT DISTINCT resolution FROM entity_resolution_candidate WHERE import_job_id = $1 AND group_key = $2`,
      [job.id, group],
    );
    expect(rows).toHaveLength(1);
  });

  it('a dry run finishing after its job changed is discarded', async () => {
    const job = await requestDryRun(r, await mapped());
    // The job moves on while the worker reads the file (as a person's change would).
    const moving = {
      ...store,
      get: async (area: Parameters<typeof store.get>[0], key: string) => {
        const bytes = await store.get(area, key);
        await owner.query(`UPDATE import_job SET version = version + 1 WHERE id = $1`, [job.id]);
        return bytes;
      },
    };
    expect(await runDryRun({ ...deps(), store: moving }, r, job.id)).toBe('skipped');
    const { rows } = await owner.query(`SELECT count(*)::int AS n FROM import_record WHERE import_job_id = $1`, [
      job.id,
    ]);
    expect(rows[0].n).toBe(0);
  });
});
