import type { INestApplication } from '@nestjs/common';
import { createDatabase, type Database, memoryObjectStore } from '@guestit/backend';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ImportCommitService } from '../../src/modules/import/import-commit.service';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import {
  getJob,
  requestAnalysis,
  requestCommit,
  requestDryRun,
  RESOLUTION_MAPPING,
  runAnalysis,
  runDryRun,
  saveMapping,
  sendRollback,
  uploaded,
} from './imports-setup';

// Block B25, acceptance 6: the commit handles 1,000 rows per 30 seconds and
// the rollback is of the same order — guests through the guest service,
// reservations through the reservation service with the capacity check and
// the table assignment path, provenance, results and the reconciliation.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
let commits: ImportCommitService;
let r: Restaurant;
const store = memoryObjectStore();
const clock = new FakeClock(new Date('2026-09-24T10:00:00Z'));

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, imports: { store } });
  commits = app.get(ImportCommitService);
  r = await restaurant(app, 'commit-perf');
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

function bigExport(rows: number): Buffer {
  const lines = ['Nummer;Datum;Tijd;Personen;Naam;E-mail;Telefoon;Status;Tafel;Dieet'];
  for (let i = 0; i < rows; i += 1) {
    const day = String((i % 28) + 1).padStart(2, '0');
    const month = i % 2 ? '10' : '11';
    lines.push(
      [
        `P-${100000 + i}`,
        `${day}-${month}-2026`,
        `${17 + (i % 5)}:${i % 2 ? '30' : '00'}`,
        String((i % 4) + 1),
        `Gast ${i}`,
        `perf${i}@example.test`,
        `06${String(20000000 + i).slice(-8)}`,
        i % 7 ? 'Bevestigd' : 'Geannuleerd',
        ['K1', 'K2', 'S1', 'S2', ''][i % 5],
        '',
      ].join(';'),
    );
  }
  return Buffer.from(lines.join('\n'));
}

describe('commit and rollback at scale (acceptance 6)', () => {
  it('1,000 rows commit within 30 seconds and roll back within 30 seconds', async () => {
    const analysed = await requestAnalysis(r, await uploaded(r, 'perf.csv', bigExport(1_000)));
    await runAnalysis({ db: worker, store, ai: null }, r, analysed.id);
    const mapped = await saveMapping(r, await getJob(r, analysed.id), RESOLUTION_MAPPING);
    await requestDryRun(r, mapped);
    expect(await runDryRun({ db: worker, store, now: () => clock.now() }, r, mapped.id)).toBe('validated');
    const job = await getJob(r, mapped.id);
    expect(job.preview).toMatchObject({ records: 1_000, pending: 0, ready: true });

    let started = performance.now();
    await requestCommit(r, job);
    expect(await commits.runCommit(r.scope, job.id)).toBe('committed');
    const commitSeconds = (performance.now() - started) / 1000;
    const done = await getJob(r, job.id);
    expect(done.commit).toMatchObject({ total: 1_000, done: 1_000, failed: 0 });
    expect(done.commit!.reservations.created + done.commit!.skipped).toBe(1_000);
    expect(done.reconciliation!.items.find((i) => i.item === 'rows')).toMatchObject({ expected: 1_000, actual: 1_000 });
    expect(commitSeconds, `commit took ${commitSeconds.toFixed(1)} s`).toBeLessThan(30);

    started = performance.now();
    expect((await sendRollback(r, done, 'Performance test')).status).toBe(202);
    expect(await commits.runRollback(r.scope, job.id)).toBe('rolled_back');
    const rollbackSeconds = (performance.now() - started) / 1000;
    const rolled = await getJob(r, job.id);
    expect(rolled.rollback).toMatchObject({ failed: 0, skipped: 0 });
    expect(rollbackSeconds, `rollback took ${rollbackSeconds.toFixed(1)} s`).toBeLessThan(30);
  }, 240_000);
});
