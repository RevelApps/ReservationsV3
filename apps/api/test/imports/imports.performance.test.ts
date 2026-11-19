import type { INestApplication } from '@nestjs/common';
import { ImportJob } from '@guestit/contracts';
import { createDatabase, type Database, memoryObjectStore, simulatedImportAi } from '@guestit/backend';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { getJob, requestAnalysis, runAnalysis, uploaded } from './imports-setup';

// Block B23, acceptance 6: 10,000 rows are analysed and mapped within 60 s —
// upload, schema discovery, the masked AI proposal and its checks, and a
// manual mapping checked on the sample.

let tdb: TestDatabase;
let app: INestApplication;
let worker: Database;
let r: Restaurant;
const store = memoryObjectStore();
const clock = new FakeClock(new Date('2026-09-24T10:00:00Z'));

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, imports: { store } });
  r = await restaurant(app, 'imports-perf');
  worker = createDatabase(tdb.appUrl, { maxConnections: 2 });
}, 180_000);

afterAll(async () => {
  await worker?.destroy();
  await app?.close();
  await tdb?.stop();
});

function bigExport(rows: number): Buffer {
  const statuses = ['Bevestigd', 'Geannuleerd', 'Aanvraag', 'No-show'];
  const lines = ['Reserveringsnummer;Datum;Tijd;Personen;Naam;E-mail;Telefoon;Status;Opmerking'];
  for (let i = 0; i < rows; i += 1) {
    const day = String((i % 28) + 1).padStart(2, '0');
    lines.push(
      [
        `R-${100000 + i}`,
        `${day}-0${(i % 9) + 1}-2026`,
        `${17 + (i % 5)}:${i % 2 ? '30' : '00'}`,
        String((i % 8) + 1),
        `Gast ${i} Achternaam`,
        `gast${i}@example.test`,
        `06${String(10000000 + i).slice(-8)}`,
        statuses[i % 4],
        i % 3 ? '' : `Opmerking ${i}`,
      ].join(';'),
    );
  }
  return Buffer.from(lines.join('\n'));
}

describe('import at scale (acceptance 6)', () => {
  it('10,000 rows: uploaded, analysed and mapped within 60 seconds', async () => {
    const started = performance.now();
    const job = await requestAnalysis(r, await uploaded(r, 'big.csv', bigExport(10_000)));
    expect(await runAnalysis({ db: worker, store, ai: simulatedImportAi() }, r, job.id)).toBe('analyzed');
    const analysed = await getJob(r, job.id);
    expect(analysed.schema!.recordCount).toBe(10_000);
    const res = await r.admin.send(
      'post',
      r.path(`/imports/${job.id}/map`),
      {
        version: analysed.version,
        mappings: analysed.mapping!.entries.map((e) => ({ sourceColumn: e.sourceColumn, targetField: e.targetField })),
        valueMappings: analysed.mapping!.valueMappings,
      },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(ImportJob.parse(res.body).status).toBe('mapped');
    const seconds = (performance.now() - started) / 1000;
    expect(seconds).toBeLessThan(60);
  }, 120_000);
});
