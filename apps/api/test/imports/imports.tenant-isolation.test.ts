import type { INestApplication } from '@nestjs/common';
import { type ImportJob, ImportJobList } from '@guestit/contracts';
import { createDatabase, type Database, memoryObjectStore, simulatedImportAi } from '@guestit/backend';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { analysed, runAnalysis, uploaded } from './imports-setup';

// Block B23: imports are per tenant (three locks: scope from the request,
// repository filters, row-level security). Another organisation's import is
// 404 on every route — through its own URL and through the caller's own URL
// with a foreign id; an analysis job with the wrong scope finds nothing; and
// the application role sees no foreign rows at all.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
let a: Restaurant;
let b: Restaurant;
let aJob: ImportJob;
const store = memoryObjectStore();
const clock = new FakeClock(new Date('2026-09-24T10:00:00Z'));

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, imports: { store } });
  a = await restaurant(app, 'imports-iso-a');
  b = await restaurant(app, 'imports-iso-b');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  worker = createDatabase(tdb.appUrl, { maxConnections: 2 });
  aJob = await analysed({ db: worker, store, ai: simulatedImportAi() }, a, 'reservations-semicolon.csv');
}, 180_000);

afterAll(async () => {
  await worker?.destroy();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('imports across tenants', () => {
  it('B cannot read, analyse or map A’s import through A’s URL (404)', async () => {
    const path = a.path(`/imports/${aJob.id}`);
    expect((await b.admin.send('get', path)).status).toBe(404);
    expect((await b.admin.send('get', a.path('/imports'))).status).toBe(404);
    expect(
      (await b.admin.send('post', `${path}/analyze`, { version: aJob.version }, { headers: idempotency() })).status,
    ).toBe(404);
    const map = await b.admin.send(
      'post',
      `${path}/map`,
      { version: aJob.version, mappings: [] },
      { headers: idempotency() },
    );
    expect(map.status).toBe(404);
  });

  it('B cannot reach A’s import with its own URL and A’s id (404); B’s list does not show it', async () => {
    const path = b.path(`/imports/${aJob.id}`);
    expect((await b.admin.send('get', path)).status).toBe(404);
    expect(
      (await b.admin.send('post', `${path}/analyze`, { version: aJob.version }, { headers: idempotency() })).status,
    ).toBe(404);
    const map = await b.admin.send(
      'post',
      `${path}/map`,
      { version: aJob.version, mappings: [] },
      { headers: idempotency() },
    );
    expect(map.status).toBe(404);
    const list = ImportJobList.parse((await b.admin.send('get', b.path('/imports'))).body);
    expect(list.items.map((item) => item.id)).not.toContain(aJob.id);
  });

  it('the same file in two organisations is not reported as the same file', async () => {
    const mine = await uploaded(b, 'reservations-semicolon.csv');
    expect(mine.sameFileAs).toBeNull();
  });

  it('an analysis job carrying B’s scope finds nothing of A', async () => {
    const pending = await uploaded(a, 'reservations.xml');
    await owner.query(`UPDATE import_job SET status = 'analyzing' WHERE id = $1`, [pending.id]);
    expect(await runAnalysis({ db: worker, store, ai: null }, b, pending.id)).toBe('skipped');
    const { rows } = await owner.query('SELECT status FROM import_job WHERE id = $1', [pending.id]);
    expect(rows[0].status).toBe('analyzing');
  });

  it('row-level security: in B’s context the tables show none of A’s rows', async () => {
    const appClient = new Client({ connectionString: tdb.appUrl });
    await appClient.connect();
    try {
      await appClient.query('BEGIN');
      await appClient.query("SELECT set_config('app.organisation_id', $1, true)", [b.scope.organisationId]);
      for (const table of ['import_job', 'import_source', 'import_mapping']) {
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
});
