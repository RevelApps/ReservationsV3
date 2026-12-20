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
  sendCommit,
  sendResume,
} from './imports-setup';

// DR-194 (D1, the central filter), Codex review of 0c6faf66 (the lead's design decision): the guarantee that a bookings column of
// another location never reaches a guest is a central filter where a mapping is applied to rows — the dry run
// (also the columns of a linked file of the batch) and the commit (queued, resumed). The location is read once,
// outside the running transaction. Each case was red before the filter. Invented data.
// Codex review of 368e3ab1: a dry run records the mapping versions of the files it read; a commit carries out the
// stored rows only while they hold (else 409, a new dry run), and only those files count (a cancelled one does not).
// Codex review of 68096c27: a file of a batch is not remapped while a file of it commits (409), the worker holds
// the files it read while it writes, a commit with nothing left completes, a stale interruption is not offered for
// resume, and the record of what a dry run read stays internal.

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

/** Whether any guest of the organisation holds this text (its own row or a location's). */
async function guestHolds(r: Restaurant, text: string): Promise<boolean> {
  const { rows } = await owner.query(
    `SELECT (SELECT count(*) FROM guest g WHERE g.organisation_id = $1 AND g::text LIKE '%' || $2 || '%')
          + (SELECT count(*) FROM guest_location_data gl WHERE gl.organisation_id = $1 AND gl::text LIKE '%' || $2 || '%') AS n`,
    [r.scope.organisationId, text],
  );
  return Number(rows[0].n) > 0;
}

async function batchOf(r: Restaurant, guestsCsv: string, bookingsCsv: string): Promise<[ImportJob, ImportJob]> {
  const guests = await upload(r, guestsCsv, 'guests.csv', '&group=true');
  const bookings = await upload(r, bookingsCsv, 'bookings.csv', `&batchId=${guests.batch!.id}`);
  for (const job of [guests, bookings]) {
    await requestAnalysis(r, job);
    expect(await runAnalysis({ ...deps(), ai: null }, r, job.id)).toBe('analyzed');
  }
  return [guests, bookings];
}

const SIBLING_MAPPING = [
  { sourceColumn: 'Klantnummer', targetField: 'guest.externalId' },
  { sourceColumn: 'Naam', targetField: 'guest.name' },
  { sourceColumn: 'E-mail', targetField: 'guest.email' },
  { sourceColumn: 'Bookings number Elders', targetField: null },
];

const BOOKINGS_MAPPING = [
  { sourceColumn: 'Klant', targetField: 'reservation.guestRef' },
  { sourceColumn: 'Datum', targetField: 'reservation.date' },
  { sourceColumn: 'Tijd', targetField: 'reservation.time' },
  { sourceColumn: 'Personen', targetField: 'reservation.partySize' },
];

/** A batch whose reservation file is dry-run and validated against its guest file. */
async function validatedBatch(r: Restaurant, email: string): Promise<[ImportJob, ImportJob]> {
  const [guests, bookings] = await batchOf(
    r,
    `Klantnummer;Naam;E-mail;Bookings number Elders\nK-1;Fenna Bakker;${email};4321\n`,
    'Klant;Datum;Tijd;Personen\nK-1;14-10-2026;19:00;2\nK-1;15-10-2026;19:00;2\n',
  );
  await saveMapping(r, await getJob(r, guests.id), { mappings: SIBLING_MAPPING });
  const mapped = await saveMapping(r, await getJob(r, bookings.id), { mappings: BOOKINGS_MAPPING });
  await requestDryRun(r, mapped);
  expect(await runDryRun(deps(), r, bookings.id)).toBe('validated');
  return [guests, bookings];
}

const written = async (id: string) =>
  (
    await owner.query(`SELECT count(*)::int AS n FROM import_record WHERE import_job_id = $1 AND result IS NOT NULL`, [
      id,
    ])
  ).rows[0].n as number;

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
    // The screen offers no resume the API would refuse (Codex review of 1e57fef0).
    expect(interrupted.commit?.resumable).toBe(false);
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

  it('resumable follows the location as it is now, in the job and the report: a rename that makes the column its own', async () => {
    const r = await restaurant(app, 'guard-rename');
    const job = await legacyCommit(r);
    await owner.query(
      `UPDATE import_mapping SET target_field = NULL
        WHERE import_job_id = $1 AND mapping_version = $2 AND source_column = 'Bookings number Elders'`,
      [job.id, job.mapping!.version],
    );
    expect(await commits.runCommit(r.scope, job.id, { batchSize: 1, stopAfterBatches: 1 })).toBe('interrupted');
    await legacyNote(job);
    const report = async () => {
      const res = await r.admin.send('get', r.path(`/imports/${job.id}/report`));
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return (res.body as { commit: { resumable: boolean } | null }).commit?.resumable;
    };
    expect((await getJob(r, job.id)).commit?.resumable).toBe(false);
    expect(await report()).toBe(false);
    // The location is renamed: "Elders" is now its own name, the column its own bookings count.
    await owner.query('UPDATE location SET name = $2 WHERE id = $1', [r.scope.locationId, 'Elders']);
    const renamed = await getJob(r, job.id);
    expect(renamed.commit?.resumable).toBe(true);
    expect(await report()).toBe(true);
    const res = await sendResume(r, renamed);
    expect(res.status, JSON.stringify(res.body)).toBe(202);
    expect(await commits.runCommit(r.scope, job.id)).toBe('committed');
  }, 60_000);

  it('a file of the batch remapped after the dry run: the commit asks for a new dry run and writes nothing', async () => {
    const r = await restaurant(app, 'guard-remap');
    const [guests, bookings] = await batchOf(
      r,
      'Klantnummer;Naam;E-mail;Bookings number Elders\nK-1;Fenna Bakker;fenna.remap@example.test;4321\n',
      'Klant;Datum;Tijd;Personen\nK-1;14-10-2026;19:00;2\n',
    );
    await saveMapping(r, await getJob(r, guests.id), { mappings: SIBLING_MAPPING });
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
    // The rows as a dry run from before the filter stored them: the sibling's count of another location in the notes.
    await owner.query(
      `UPDATE import_record SET normalised_json = jsonb_set(normalised_json, '{notes}', '"4321"') WHERE import_job_id = $1`,
      [bookings.id],
    );
    // The sibling is remapped since (its mapping version changes); the stored rows are not what it gives now.
    await saveMapping(r, await getJob(r, guests.id), {
      mappings: SIBLING_MAPPING.map((m) => (m.sourceColumn === 'Naam' ? { ...m, targetField: 'guest.firstName' } : m)),
    });
    const res = await sendCommit(r, await getJob(r, bookings.id));
    expect([res.status, codeOf(res)]).toEqual([409, 'IMPORT_DRY_RUN_STALE']);
    await commits.runCommit(r.scope, bookings.id);
    expect((await getJob(r, bookings.id)).status).toBe('validated');
    expect(await guestHolds(r, '4321')).toBe(false);
  }, 60_000);

  it('a cancelled file of the batch with such a mapping blocks nothing: the clean file is committed', async () => {
    const r = await restaurant(app, 'guard-cancelled');
    const [guests, bookings] = await batchOf(
      r,
      'Klantnummer;Naam;E-mail;Bookings number Elders\nK-1;Fenna Bakker;fenna.cancel@example.test;4321\n',
      'Klant;Naam;Datum;Tijd;Personen\nK-2;Gijs Test;14-10-2026;19:00;2\n',
    );
    await legacyNote(await saveMapping(r, await getJob(r, guests.id), { mappings: SIBLING_MAPPING }), 'guest.notes');
    const cancel = await r.admin.send(
      'post',
      r.path(`/imports/${guests.id}/cancel`),
      { version: (await getJob(r, guests.id)).version },
      { headers: idempotency() },
    );
    expect(cancel.status, JSON.stringify(cancel.body)).toBe(200);
    const mapped = await saveMapping(r, await getJob(r, bookings.id), {
      mappings: [
        { sourceColumn: 'Klant', targetField: 'reservation.guestRef' },
        { sourceColumn: 'Naam', targetField: 'guest.name' },
        { sourceColumn: 'Datum', targetField: 'reservation.date' },
        { sourceColumn: 'Tijd', targetField: 'reservation.time' },
        { sourceColumn: 'Personen', targetField: 'reservation.partySize' },
      ],
    });
    await requestDryRun(r, mapped);
    expect(await runDryRun(deps(), r, bookings.id)).toBe('validated');
    const res = await sendCommit(r, await getJob(r, bookings.id));
    expect(res.status, JSON.stringify(res.body)).toBe(202);
    expect(await commits.runCommit(r.scope, bookings.id)).toBe('committed');
    const { rows } = await owner.query('SELECT result FROM import_record WHERE import_job_id = $1', [bookings.id]);
    expect(rows).toEqual([{ result: 'created' }]);
    expect(await guestHolds(r, '4321')).toBe(false);
  }, 60_000);

  it('a dry run from before the record of what it read: the commit asks for a new dry run', async () => {
    const r = await restaurant(app, 'guard-legacy-preview');
    const job = await upload(r, GUESTS, 'guests.csv');
    await requestAnalysis(r, job);
    expect(await runAnalysis({ ...deps(), ai: null }, r, job.id)).toBe('analyzed');
    const mapped = await saveMapping(r, await getJob(r, job.id), { mappings: MAPPING });
    await requestDryRun(r, mapped, {});
    expect(await runDryRun(deps(), r, job.id)).toBe('validated');
    await owner.query(`UPDATE import_job SET counts_json = counts_json - 'mappingVersions' WHERE id = $1`, [job.id]);
    const res = await sendCommit(r, await getJob(r, job.id));
    expect([res.status, codeOf(res)]).toEqual([409, 'IMPORT_DRY_RUN_STALE']);
    // A commit queued before the deploy: the worker stops it without writing a row.
    await owner.query(
      `UPDATE import_job SET status = 'committing', commit_run = dry_run, committed_by = $2, commit_started_at = now() WHERE id = $1`,
      [job.id, r.adminId],
    );
    expect(await commits.runCommit(r.scope, job.id)).toBe('interrupted');
    const stopped = await getJob(r, job.id);
    expect(stopped.commit?.stopReason).toBe('dry_run_stale');
    expect(stopped.commit?.resumable).toBe(false);
    expect(await guestHolds(r, 'anna.guard@example.test')).toBe(false);
  }, 60_000);

  it('a file of a batch is not remapped while a file of the batch is queued or committing (409)', async () => {
    const r = await restaurant(app, 'guard-remap-busy');
    const [guests, bookings] = await validatedBatch(r, 'fenna.busy@example.test');
    await requestCommit(r, await getJob(r, bookings.id));
    const current = await getJob(r, guests.id);
    const res = await r.admin.send(
      'post',
      r.path(`/imports/${guests.id}/map`),
      { version: current.version, valueMappings: [], mappings: SIBLING_MAPPING },
      { headers: idempotency() },
    );
    expect([res.status, codeOf(res)]).toEqual([409, 'IMPORT_BATCH_COMMITTING']);
    expect(await commits.runCommit(r.scope, bookings.id)).toBe('committed');
  }, 60_000);

  it('the worker holds the files its dry run read while it writes: a remap that slips in is seen, nothing written', async () => {
    const r = await restaurant(app, 'guard-remap-race');
    const [guests, bookings] = await validatedBatch(r, 'fenna.race@example.test');
    await requestCommit(r, await getJob(r, bookings.id));
    // A remap in flight (past its checks, before its commit) holds the sibling's row.
    const remap = new Client({ connectionString: tdb.migrationUrl });
    await remap.connect();
    try {
      await remap.query('BEGIN');
      await remap.query('SELECT id FROM import_job WHERE id = $1 FOR UPDATE', [guests.id]);
      const { rows } = await remap.query('SELECT pg_current_xact_id()::text AS xid');
      let finished = false;
      const running = commits.runCommit(r.scope, bookings.id).finally(() => {
        finished = true;
      });
      // Synchronised on the lock, not on time: the worker is seen waiting for the remap's transaction.
      const waiting = async () =>
        (
          await owner.query(
            `SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'transactionid' AND NOT granted
                AND transactionid::text = $1`,
            [rows[0].xid],
          )
        ).rows[0].n > 0;
      const deadline = Date.now() + 20_000;
      while (!finished && !(await waiting()) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(finished, 'the worker did not wait for the remap').toBe(false);
      expect(await waiting()).toBe(true);
      await remap.query('UPDATE import_job SET mapping_version = mapping_version + 1 WHERE id = $1', [guests.id]);
      await remap.query('COMMIT');
      expect(await running).toBe('interrupted');
    } finally {
      await remap.end();
    }
    expect((await getJob(r, bookings.id)).commit?.stopReason).toBe('dry_run_stale');
    expect(await written(bookings.id)).toBe(0);
  }, 60_000);

  it('a commit with nothing left to write completes, even when a file of the batch changed since', async () => {
    const r = await restaurant(app, 'guard-complete');
    const [guests, bookings] = await validatedBatch(r, 'fenna.done@example.test');
    await requestCommit(r, await getJob(r, bookings.id));
    // Every row written, the job not yet completed (the last transaction did not run).
    expect(await commits.runCommit(r.scope, bookings.id, { batchSize: 2, stopAfterBatches: 1 })).toBe('interrupted');
    expect(await written(bookings.id)).toBe(2);
    await owner.query(`UPDATE import_job SET status = 'committing' WHERE id = $1`, [bookings.id]);
    await owner.query('UPDATE import_job SET mapping_version = mapping_version + 1 WHERE id = $1', [guests.id]);
    expect(await commits.runCommit(r.scope, bookings.id)).toBe('committed');
  }, 60_000);

  it('the record of what a dry run read stays internal: the job as the API sends it has no versions or files', async () => {
    const r = await restaurant(app, 'guard-internal');
    const [guests, bookings] = await validatedBatch(r, 'fenna.internal@example.test');
    const res = await r.admin.send('get', r.path(`/imports/${bookings.id}`));
    expect(res.status).toBe(200);
    const raw = JSON.stringify(res.body);
    expect(raw).toContain('"preview"');
    expect(raw).not.toContain('mappingVersions');
    // The batch lists its files by design; the preview names none of them.
    expect(JSON.stringify((res.body as { preview: unknown }).preview)).not.toContain(guests.id);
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
