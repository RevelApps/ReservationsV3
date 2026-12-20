import type { INestApplication } from '@nestjs/common';
import { createDatabase, type Database, memoryObjectStore } from '@guestit/backend';
import { ImportJob } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { ImportCommitService } from '../../src/modules/import/import-commit.service';
import {
  getJob,
  requestAnalysis,
  requestCommit,
  requestDryRun,
  runAnalysis,
  runDryRun,
  saveMapping,
  sendResume,
} from './imports-setup';

// DR-194 (D1, the central filter), Codex review of 0c6faf66 (the lead's design decision): the guarantee that a bookings column of
// another location never reaches a guest is a central filter where a mapping is applied to rows — the dry run
// (also the columns of a linked file of the batch) and the commit (queued, resumed). The location is read once,
// outside the running transaction. Each case was red before the filter. Invented data.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
let commits: ImportCommitService;
const clock = new FakeClock(new Date('2026-12-20T10:00:00.000Z'));
const store = memoryObjectStore();
const deps = (db: Database = worker) => ({ db, store, now: () => clock.now() });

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

const codeOf = (res: { body: unknown }) => (res.body as { error?: { code?: string } }).error?.code;

async function upload(r: Restaurant, text: string, filename: string, query = ''): Promise<ImportJob> {
  const res = await r.admin.send(
    'post',
    r.path(`/imports?filename=${encodeURIComponent(filename)}${query}`),
    Buffer.from(text, 'utf8'),
    { headers: { ...idempotency(), 'Content-Type': 'application/octet-stream' } },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return ImportJob.parse(res.body);
}

/** A mapping saved before D1: the bookings column of another location as a guest note (written directly). */
const legacyNote = (job: ImportJob, field = 'guest.noteField') =>
  owner.query(
    `UPDATE import_mapping SET target_field = $3
      WHERE import_job_id = $1 AND mapping_version = $2 AND source_column = 'Bookings number Elders'`,
    [job.id, job.mapping!.version, field],
  );

const GUESTS =
  'Naam;E-mail;Bookings number Elders\nAnna Test;anna.guard@example.test;4321\nBram Test;bram.guard@example.test;8765\n';
const MAPPING = [
  { sourceColumn: 'Naam', targetField: 'guest.name' },
  { sourceColumn: 'E-mail', targetField: 'guest.email' },
  { sourceColumn: 'Bookings number Elders', targetField: null },
];

/** A guest file dry-run as allowed, its commit requested, then its mapping as saved before D1. */
async function legacyCommit(r: Restaurant): Promise<ImportJob> {
  const job = await upload(r, GUESTS, 'guests.csv');
  await requestAnalysis(r, job);
  expect(await runAnalysis({ ...deps(), ai: null }, r, job.id)).toBe('analyzed');
  const mapped = await saveMapping(r, await getJob(r, job.id), { mappings: MAPPING });
  const requested = await requestDryRun(r, mapped, {});
  expect(await runDryRun(deps(), r, requested.id)).toBe('validated');
  const committing = await requestCommit(r, await getJob(r, job.id));
  await legacyNote(committing);
  return committing;
}

describe('a bookings column of another location never reaches a guest, whatever path (DR-194 k)', () => {
  it('a linked guest file of the batch with such a mapping gives the reservation file no note from it', async () => {
    const r = await restaurant(app, 'guard-sibling');
    const guests = await upload(
      r,
      'Klantnummer;Naam;E-mail;Bookings number Elders\nK-1;Fenna Bakker;fenna.guard@example.test;4321\n',
      'guests.csv',
      '&group=true',
    );
    const bookings = await upload(
      r,
      'Klant;Datum;Tijd;Personen\nK-1;14-10-2026;19:00;2\n',
      'bookings.csv',
      `&batchId=${guests.batch!.id}`,
    );
    for (const job of [guests, bookings]) {
      await requestAnalysis(r, job);
      expect(await runAnalysis({ ...deps(), ai: null }, r, job.id)).toBe('analyzed');
    }
    const guestsMapped = await saveMapping(r, await getJob(r, guests.id), {
      mappings: [
        { sourceColumn: 'Klantnummer', targetField: 'guest.externalId' },
        { sourceColumn: 'Naam', targetField: 'guest.name' },
        { sourceColumn: 'E-mail', targetField: 'guest.email' },
        { sourceColumn: 'Bookings number Elders', targetField: null },
      ],
    });
    // The guest notes are what a linked file takes from its sibling (batch-link.ts).
    await legacyNote(guestsMapped, 'guest.notes');
    const mapped = await saveMapping(r, await getJob(r, bookings.id), {
      mappings: [
        { sourceColumn: 'Klant', targetField: 'reservation.guestRef' },
        { sourceColumn: 'Datum', targetField: 'reservation.date' },
        { sourceColumn: 'Tijd', targetField: 'reservation.time' },
        { sourceColumn: 'Personen', targetField: 'reservation.partySize' },
      ],
    });
    await requestDryRun(r, mapped);
    expect(await runDryRun(deps(), r, bookings.id)).toBe('validated');
    const { rows } = await owner.query('SELECT normalised_json FROM import_record WHERE import_job_id = $1', [
      bookings.id,
    ]);
    expect(JSON.stringify(rows)).toContain('Fenna Bakker');
    expect(JSON.stringify(rows)).not.toContain('4321');
  }, 60_000);

  it('a queued commit of a job whose mapping was saved before D1 stops before writing anything', async () => {
    const r = await restaurant(app, 'guard-queued');
    const job = await legacyCommit(r);
    expect(await commits.runCommit(r.scope, job.id)).toBe('interrupted');
    const after = await getJob(r, job.id);
    expect(after.status).toBe('interrupted');
    expect(after.commit?.stopReason).toBe('other_location_column');
    const written = await owner.query(
      `SELECT count(*)::int AS n FROM import_record WHERE import_job_id = $1 AND result IS NOT NULL`,
      [job.id],
    );
    expect(written.rows[0].n).toBe(0);
  }, 60_000);

  it('an interrupted commit of such a job is not resumed (422), and its worker stops too', async () => {
    const r = await restaurant(app, 'guard-resume');
    const job = await legacyCommit(r);
    // Interrupted after its first row, as before the deploy (the mapping was clean then).
    await owner.query(
      `UPDATE import_mapping SET target_field = NULL
        WHERE import_job_id = $1 AND mapping_version = $2 AND source_column = 'Bookings number Elders'`,
      [job.id, job.mapping!.version],
    );
    expect(await commits.runCommit(r.scope, job.id, { batchSize: 1, stopAfterBatches: 1 })).toBe('interrupted');
    await legacyNote(job);
    const interrupted = await getJob(r, job.id);
    const res = await sendResume(r, interrupted);
    expect([res.status, codeOf(res)]).toEqual([422, 'IMPORT_OTHER_LOCATION_COLUMN']);
    // A resume queued before the deploy: the worker stops it as well.
    await owner.query(`UPDATE import_job SET status = 'committing' WHERE id = $1`, [job.id]);
    expect(await commits.runCommit(r.scope, job.id)).toBe('interrupted');
    const written = await owner.query(
      `SELECT count(*)::int AS n FROM import_record WHERE import_job_id = $1 AND result IS NOT NULL`,
      [job.id],
    );
    expect(written.rows[0].n).toBe(1);
  }, 60_000);

  it('the dry run reads the location without a second connection (a pool of one does not stall)', async () => {
    const r = await restaurant(app, 'guard-pool');
    const job = await upload(r, GUESTS, 'guests.csv');
    await requestAnalysis(r, job);
    expect(await runAnalysis({ ...deps(), ai: null }, r, job.id)).toBe('analyzed');
    const mapped = await saveMapping(r, await getJob(r, job.id), { mappings: MAPPING });
    await requestDryRun(r, mapped, {});
    const single = createDatabase(tdb.appUrl, { maxConnections: 1 });
    try {
      const outcome = await Promise.race([
        runDryRun(deps(single), r, job.id),
        new Promise<string>((resolve) => setTimeout(() => resolve('stalled'), 15_000)),
      ]);
      expect(outcome).toBe('validated');
    } finally {
      await single.destroy();
    }
  }, 60_000);
});
