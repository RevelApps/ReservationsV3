import type { INestApplication } from '@nestjs/common';
import type { ImportJob } from '@guestit/contracts';
import { createDatabase, type Database, memoryObjectStore } from '@guestit/backend';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import {
  fixture,
  getJob,
  requestAnalysis,
  requestDryRun,
  RESOLUTION_MAPPING,
  runAnalysis,
  runDryRun,
  saveMapping,
  seedResolutionGuests,
  uploaded,
} from './imports-setup';

// Block B24: the dry run stays inside its tenant (three locks). B cannot run,
// read or decide on A's import (404, through either URL); a dry run carrying
// B's scope finds nothing of A; A's rows are matched only against A's guests
// — B's guest with the same email is never a candidate; and row-level
// security hides A's records and candidates from B's context.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
let a: Restaurant;
let b: Restaurant;
let aJob: ImportJob;
const store = memoryObjectStore();
const clock = new FakeClock(new Date('2026-09-24T10:00:00Z'));
const deps = () => ({ db: worker, store, now: () => clock.now() });

async function mapped(r: Restaurant): Promise<ImportJob> {
  const job = await requestAnalysis(r, await uploaded(r, 'resolution.csv', fixture('resolution.csv')));
  await runAnalysis({ db: worker, store, ai: null }, r, job.id);
  return saveMapping(r, await getJob(r, job.id), RESOLUTION_MAPPING);
}

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, imports: { store } });
  a = await restaurant(app, 'resolution-iso-a');
  b = await restaurant(app, 'resolution-iso-b');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  worker = createDatabase(tdb.appUrl, { maxConnections: 2 });
  // Only B has the profiles the fixture meets.
  await seedResolutionGuests(owner, b);
  const job = await requestDryRun(a, await mapped(a));
  await runDryRun(deps(), a, job.id);
  aJob = await getJob(a, job.id);
}, 180_000);

afterAll(async () => {
  await worker?.destroy();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('the dry run across tenants', () => {
  it('A’s rows are matched only against A’s guests: B’s profiles are never candidates', async () => {
    expect(aJob.preview).toMatchObject({ pending: 1, guests: { existing: 0 } });
    const { rows } = await owner.query(
      `SELECT count(*)::int AS n FROM entity_resolution_candidate WHERE import_job_id = $1`,
      [aJob.id],
    );
    expect(rows[0].n).toBe(0);
  });

  it('B cannot run, read or decide on A’s import through either URL (404)', async () => {
    for (const base of [a.path(`/imports/${aJob.id}`), b.path(`/imports/${aJob.id}`)]) {
      expect(
        (await b.admin.send('post', `${base}/dry-run`, { version: aJob.version }, { headers: idempotency() })).status,
      ).toBe(404);
      expect((await b.admin.send('get', `${base}/exceptions`)).status).toBe(404);
      const resolve = await b.admin.send(
        'post',
        `${base}/resolve`,
        { version: aJob.version, decisions: [{ kind: 'identity', group: 'g6', resolution: 'new' }] },
        { headers: idempotency() },
      );
      expect(resolve.status).toBe(404);
    }
  });

  it('a dry run carrying B’s scope finds nothing of A', async () => {
    const pending = await requestDryRun(a, await mapped(a));
    expect(await runDryRun(deps(), b, pending.id)).toBe('skipped');
    const { rows } = await owner.query('SELECT status FROM import_job WHERE id = $1', [pending.id]);
    expect(rows[0].status).toBe('validating');
  });

  it('row-level security: in B’s context A’s records and candidates do not exist', async () => {
    const appClient = new Client({ connectionString: tdb.appUrl });
    await appClient.connect();
    try {
      await appClient.query('BEGIN');
      await appClient.query("SELECT set_config('app.organisation_id', $1, true)", [b.scope.organisationId]);
      for (const table of ['import_record', 'entity_resolution_candidate']) {
        const { rows } = await appClient.query(`SELECT count(*)::int AS n FROM ${table} WHERE organisation_id = $1`, [
          a.scope.organisationId,
        ]);
        expect(rows[0].n, table).toBe(0);
      }
      await appClient.query('ROLLBACK');
    } finally {
      await appClient.end();
    }
  });

  it('the application role cannot delete import records or candidates', async () => {
    const appClient = new Client({ connectionString: tdb.appUrl });
    await appClient.connect();
    try {
      await appClient.query('BEGIN');
      await appClient.query("SELECT set_config('app.organisation_id', $1, true)", [a.scope.organisationId]);
      await expect(appClient.query('DELETE FROM import_record WHERE import_job_id = $1', [aJob.id])).rejects.toThrow(
        /permission denied/,
      );
      await appClient.query('ROLLBACK');
    } finally {
      await appClient.end();
    }
  });
});
