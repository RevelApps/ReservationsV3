import type { INestApplication } from '@nestjs/common';
import { createDatabase, type Database, memoryObjectStore } from '@guestit/backend';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import {
  getJob,
  requestAnalysis,
  requestDryRun,
  RESOLUTION_MAPPING,
  runAnalysis,
  runDryRun,
  saveMapping,
  uploaded,
} from './imports-setup';

// Block B24, acceptance 6: a dry run of 10,000 rows finishes within 120 s —
// reading, validation, grouping, matching against 2,000 existing profiles,
// times in the location's zone, tables and clashes, the plans, the records
// and the preview.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
let r: Restaurant;
const store = memoryObjectStore();
const clock = new FakeClock(new Date('2026-09-24T10:00:00Z'));

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, imports: { store } });
  r = await restaurant(app, 'resolution-perf');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  worker = createDatabase(tdb.appUrl, { maxConnections: 2 });
  // 2,000 existing profiles: every fifth row of the export meets one.
  await owner.query(
    `INSERT INTO guest (organisation_id, name, email)
     SELECT $1, 'Gast ' || i, 'gast' || i || '@example.test' FROM generate_series(0, 9999, 5) AS i`,
    [r.scope.organisationId],
  );
}, 180_000);

afterAll(async () => {
  await worker?.destroy();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

function bigExport(rows: number): Buffer {
  const lines = ['Nummer;Datum;Tijd;Personen;Naam;E-mail;Telefoon;Status;Tafel;Dieet'];
  for (let i = 0; i < rows; i += 1) {
    const day = String((i % 28) + 1).padStart(2, '0');
    const month = i % 2 ? '10' : '11';
    lines.push(
      [
        `R-${100000 + i}`,
        `${day}-${month}-2026`,
        `${17 + (i % 5)}:${i % 2 ? '30' : '00'}`,
        String((i % 4) + 1),
        `Gast ${i}`,
        `gast${i}@example.test`,
        `06${String(10000000 + i).slice(-8)}`,
        i % 7 ? 'Bevestigd' : 'Geannuleerd',
        ['K1', 'K2', 'S1', 'Serre', ''][i % 5],
        '',
      ].join(';'),
    );
  }
  return Buffer.from(lines.join('\n'));
}

describe('dry run at scale (acceptance 6)', () => {
  it('10,000 rows within 120 seconds', async () => {
    const analysed = await requestAnalysis(r, await uploaded(r, 'big.csv', bigExport(10_000)));
    await runAnalysis({ db: worker, store, ai: null }, r, analysed.id);
    const job = await saveMapping(r, await getJob(r, analysed.id), RESOLUTION_MAPPING);
    const started = performance.now();
    await requestDryRun(r, job);
    expect(await runDryRun({ db: worker, store, now: () => clock.now() }, r, job.id)).toBe('validated');
    const done = await getJob(r, job.id);
    const seconds = (performance.now() - started) / 1000;
    expect(done.preview).toMatchObject({ records: 10_000, guests: { existing: 2_000, new: 8_000 } });
    expect(seconds).toBeLessThan(120);
  }, 240_000);
});
