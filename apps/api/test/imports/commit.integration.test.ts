import type { INestApplication } from '@nestjs/common';
import { ErrorEnvelope, ImportJob, ImportReport, LocationReport } from '@guestit/contracts';
import { createDatabase, type Database, memoryObjectStore } from '@guestit/backend';
import { Client } from 'pg';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ImportCommitService } from '../../src/modules/import/import-commit.service';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { eventually } from '../support/test-worker';
import {
  getJob,
  readyJob,
  requestCommit,
  runDryRun,
  seedResolutionGuests,
  sendCommit,
  sendDryRun,
  sendResume,
  sendRollback,
} from './imports-setup';

// Block B25 — import: transactional write, rollback and reconciliation
// (AIMIG-010..013, IMPORT-006..009; ADR 0006; DR-103) against a real
// database, with fixtures/resolution.csv made ready by the B24 decisions:
//   - the commit carries out exactly the stored plans through the domain
//     services: guests created, linked, merged; reservations with their
//     table, history as it was, nothing sent to guests (DR-103 b, c);
//   - acceptance 1: an interrupted commit resumes without duplicates;
//   - acceptance 2: the rollback reverts exactly its own changes; what a
//     person changed since is skipped and in the report;
//   - acceptance 3: the same file again is 409 DUPLICATE_IMPORT unless
//     confirmed; a rolled-back import does not count;
//   - acceptance 4: the reconciliation compares the source with what was written;
//   - the api runs the jobs itself (DR-103 a).
// Isolation: commit.tenant-isolation.test.ts; 1,000 rows: commit.performance.test.ts.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
let commits: ImportCommitService;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const store = memoryObjectStore();
const err = (res: request.Response) => ErrorEnvelope.parse(res.body).error;
const deps = () => ({ db: worker, store, now: () => clock.now() });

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

let counter = 0;
async function prepared(options: Parameters<typeof readyJob>[3] = {}) {
  counter += 1;
  const r = await restaurant(app, `commit-${counter}`);
  const guests = await seedResolutionGuests(owner, r);
  const job = await readyJob(deps(), r, guests, options);
  return { r, guests, job };
}

async function committed(r: Restaurant, job: ImportJob, body: object = {}) {
  const started = await requestCommit(r, job, body);
  expect(started.status).toBe('committing');
  expect(await commits.runCommit(r.scope, job.id)).toBe('committed');
  return getJob(r, job.id);
}

async function reservations(r: Restaurant) {
  const { rows } = await owner.query<{
    id: string;
    source: string;
    booking_status: string;
    visit_status: string;
    guest_id: string | null;
    guest_name: string | null;
    zone_id: string;
    start_at: Date;
    left_at: Date | null;
    version: number;
  }>(
    `SELECT id, source, booking_status, visit_status, guest_id, guest_name, zone_id, start_at, left_at, version
     FROM reservation WHERE location_id = $1 ORDER BY start_at, id`,
    [r.scope.locationId],
  );
  return rows;
}

async function recordsOf(jobId: string) {
  const { rows } = await owner.query<{
    row_number: number;
    result: string | null;
    result_code: string | null;
    guest_id: string | null;
    reservation_id: string | null;
    rollback_result: string | null;
    rollback_code: string | null;
  }>(
    `SELECT row_number, result, result_code, guest_id, reservation_id, rollback_result, rollback_code
     FROM import_record r JOIN import_job j ON j.id = r.import_job_id
     WHERE r.import_job_id = $1 AND r.run = j.commit_run ORDER BY row_number`,
    [jobId],
  );
  return new Map(rows.map((row) => [row.row_number, row]));
}

async function activeAssignments(reservationId: string) {
  const { rows } = await owner.query<{ table_id: string }>(
    `SELECT DISTINCT o.table_id FROM table_assignment ta JOIN table_occupancy o ON o.assignment_id = ta.id
     WHERE ta.reservation_id = $1 AND ta.active`,
    [reservationId],
  );
  return rows.map((row) => row.table_id);
}

async function countOf(table: string, where = 'true', params: unknown[] = []) {
  const { rows } = await owner.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`, params);
  return rows[0]!.n;
}

describe('the commit (block B25)', () => {
  // DB-heavy integration test; under CI load up to ~16 s
  it('needs a dry run with every decision taken (409 IMPORT_NOT_READY); a stale version is refused', async () => {
    counter += 1;
    const r = await restaurant(app, `commit-${counter}`);
    const guests = await seedResolutionGuests(owner, r);
    const ready = await readyJob(deps(), r, guests);
    // A fresh dry run brings the pending rows back.
    const again = await sendDryRun(r, ready);
    expect(again.status).toBe(202);
    expect(await runDryRun(deps(), r, ready.id)).toBe('validated');
    const pending = await getJob(r, ready.id);
    let res = await sendCommit(r, pending);
    expect(res.status).toBe(409);
    expect(err(res).code).toBe('IMPORT_NOT_READY');
    res = await sendCommit(r, { ...pending, version: pending.version - 1 });
    expect(res.status).toBe(409);
    expect(err(res).code).toBe('STALE_VERSION');
  }, 30_000);

  // DB-heavy integration test; under CI load up to ~16 s
  it('writes exactly the plans through the domain services, sends nothing, reconciles and audits', async () => {
    const { r, guests, job } = await prepared();
    expect(job.preview).toMatchObject({ ready: true, pending: 0, reservations: { importable: 12 } });
    const notificationsBefore = await countOf('notification');
    const outboxBefore = await countOf('email_outbox');
    const predictionsBefore = await countOf('prediction');

    const done = await committed(r, job);
    expect(done.status).toBe('committed');
    expect(done.commit).toMatchObject({
      run: 1,
      total: 16,
      done: 16,
      guests: { created: 7, updated: 0, merged: 1 },
      reservations: { created: 12 },
      skipped: 1,
      failed: 3,
      committedBy: r.adminId,
      stopReason: null,
    });
    // Acceptance 4: every item matches its source count.
    expect(done.reconciliation!.differences).toBe(0);
    expect(done.reconciliation!.items).toEqual([
      { item: 'rows', expected: 16, actual: 16 },
      { item: 'guests_created', expected: 7, actual: 7 },
      { item: 'guests_updated', expected: 0, actual: 0 },
      { item: 'guests_merged', expected: 1, actual: 1 },
      { item: 'reservations_created', expected: 12, actual: 12 },
    ]);

    const rows = await recordsOf(job.id);
    expect(rows.get(1)).toMatchObject({ result: 'created', guest_id: guests.anna });
    expect(rows.get(8)).toMatchObject({ result: 'error', result_code: 'invalid' });
    expect(rows.get(10)).toMatchObject({ result: 'duplicate', result_code: 'in_file', guest_id: guests.anna });
    // R-2 and R-3 share one new profile.
    expect(rows.get(2)!.guest_id).toBeTruthy();
    expect(rows.get(3)!.guest_id).toBe(rows.get(2)!.guest_id);

    const all = await reservations(r);
    expect(all).toHaveLength(12);
    expect(all.every((x) => x.source === 'import')).toBe(true);
    // R-1 on its table K1 through the one assignment path.
    expect(await activeAssignments(rows.get(1)!.reservation_id!)).toEqual([r.k1.id]);
    // R-2 wanted K1 too: without a table (the dry run's choice).
    expect(await activeAssignments(rows.get(2)!.reservation_id!)).toEqual([]);
    // R-11 is history: done, as it was; R-15 cancelled; R-3 a request; R-14 in the Serre.
    const byId = new Map(all.map((x) => [x.id, x]));
    expect(byId.get(rows.get(11)!.reservation_id!)).toMatchObject({
      booking_status: 'confirmed',
      visit_status: 'done',
    });
    expect(byId.get(rows.get(11)!.reservation_id!)!.left_at).not.toBeNull();
    expect(byId.get(rows.get(15)!.reservation_id!)).toMatchObject({ booking_status: 'cancelled' });
    expect(await activeAssignments(rows.get(15)!.reservation_id!)).toEqual([]);
    expect(byId.get(rows.get(3)!.reservation_id!)).toMatchObject({ booking_status: 'request' });
    expect(byId.get(rows.get(14)!.reservation_id!)!.zone_id).toBe(r.serre.id);
    // R-13 has no contact data for a profile: the name stays on the reservation only.
    expect(byId.get(rows.get(13)!.reservation_id!)).toMatchObject({ guest_id: null, guest_name: 'Zonder Contact' });
    // R-7 is outside every service: imported and flagged, never moved (the second 02:30).
    expect(byId.get(rows.get(7)!.reservation_id!)!.start_at.toISOString()).toBe('2026-10-25T01:30:00.000Z');

    // The merge the person decided: Eva into Dirk.
    const { rows: eva } = await owner.query(`SELECT merged_into_id FROM guest WHERE id = $1`, [guests.eva]);
    expect(eva[0].merged_into_id).toBe(guests.dirk);

    // DR-103 b: no message, no reminder, no prediction.
    expect(await countOf('notification')).toBe(notificationsBefore);
    expect(await countOf('email_outbox')).toBe(outboxBefore);
    expect(await countOf('prediction')).toBe(predictionsBefore);

    // Provenance: one row per object, with the version the import left.
    expect(await countOf('provenance', 'import_job_id = $1', [job.id])).toBe(7 + 1 + 12);
    const { rows: audit } = await owner.query<{ action: string; n: number }>(
      `SELECT action, count(*)::int AS n FROM audit_event
       WHERE organisation_id = $1 AND action IN ('import.started', 'import.committed', 'reservation.imported', 'guest.merged')
       GROUP BY action ORDER BY action`,
      [r.scope.organisationId],
    );
    expect(audit).toEqual([
      { action: 'guest.merged', n: 1 },
      { action: 'import.committed', n: 1 },
      { action: 'import.started', n: 1 },
      { action: 'reservation.imported', n: 12 },
    ]);

    // Committed: the mapping, the dry run and the commit are closed.
    const res = await sendCommit(r, done);
    expect(err(res).code).toBe('IMPORT_COMMITTED');
    const remap = await sendDryRun(r, done);
    expect(err(remap).code).toBe('IMPORT_COMMITTED');
  }, 30_000);

  // DB-heavy integration test; under CI load up to ~16 s
  it('fills only empty fields of a matched profile and adds the dietary line, with the permission', async () => {
    const { r, guests, job } = await prepared({ dietary: true });
    const done = await committed(r, job);
    expect(done.commit!.guests.updated).toBe(1);
    const { rows } = await owner.query(`SELECT notes, email, version FROM guest WHERE id = $1`, [guests.anna]);
    expect(rows[0].notes).toBe('Dieet/allergie: Notenallergie');
    expect(rows[0].email).toBe('anna@example.test');
    const created = (await recordsOf(job.id)).get(3)!.guest_id!;
    const { rows: newGuest } = await owner.query(`SELECT notes FROM guest WHERE id = $1`, [created]);
    expect(newGuest[0].notes).toBe('Dieet/allergie: Vegetarisch');
    const { rows: provenance } = await owner.query(
      `SELECT before_json, after_json, version_after FROM provenance
       WHERE import_job_id = $1 AND entity_id = $2 AND action = 'updated'`,
      [job.id, guests.anna],
    );
    expect(provenance).toEqual([
      {
        before_json: { notes: null },
        after_json: { notes: 'Dieet/allergie: Notenallergie' },
        version_after: rows[0].version,
      },
    ]);
  }, 30_000);

  // DB-heavy integration test; under CI load up to ~16 s
  it('acceptance 1: an interrupted commit resumes with the rows not done — no duplicates', async () => {
    const { r, job } = await prepared();
    await requestCommit(r, job);
    expect(await commits.runCommit(r.scope, job.id, { batchSize: 5, stopAfterBatches: 1 })).toBe('interrupted');
    let state = await getJob(r, job.id);
    expect(state.status).toBe('interrupted');
    expect(state.commit).toMatchObject({ done: 5, stopReason: 'stopped' });
    const partial = (await reservations(r)).length;
    expect(partial).toBeGreaterThan(0);

    // Rolled back to the same place as a crash would leave it: the interrupted job is resumed by a person.
    const res = await sendResume(r, state);
    expect(res.status, JSON.stringify(res.body)).toBe(202);
    expect(ImportJob.parse(res.body).status).toBe('committing');
    expect(await commits.runCommit(r.scope, job.id, { batchSize: 5 })).toBe('committed');
    state = await getJob(r, job.id);
    expect(state.commit).toMatchObject({ done: 16, reservations: { created: 12 } });
    expect(state.reconciliation!.differences).toBe(0);
    const all = await reservations(r);
    expect(all).toHaveLength(12);
    // Every reservation number once.
    const { rows } = await owner.query<{ external_id: string; n: number }>(
      `SELECT external_id, count(*)::int AS n FROM provenance
       WHERE import_job_id = $1 AND entity_type = 'reservation' GROUP BY external_id HAVING count(*) > 1`,
      [job.id],
    );
    expect(rows).toEqual([]);
    // A job run twice changes nothing.
    expect(await commits.runCommit(r.scope, job.id)).toBe('noop');
    expect(await reservations(r)).toHaveLength(12);
    // Only an interrupted commit can be resumed.
    const again = await sendResume(r, state);
    expect(err(again).code).toBe('IMPORT_NOT_INTERRUPTED');
  }, 30_000);

  // DB-heavy integration test; under CI load up to ~16 s
  it('a table taken since the dry run follows the dry run choice: skip', async () => {
    const { r, job } = await prepared({ occupancy: 'skip' });
    // Someone booked K1 for R-1's time after the dry run.
    const { rows: blocker } = await owner.query(
      `INSERT INTO table_block (organisation_id, location_id, table_id, starts_at, ends_at, reason)
       VALUES ($1, $2, $3, '2026-10-14T16:00:00Z', '2026-10-14T20:00:00Z', 'private_hire') RETURNING id`,
      [r.scope.organisationId, r.scope.locationId, r.k1.id],
    );
    expect(blocker).toHaveLength(1);
    const done = await committed(r, job);
    const rows = await recordsOf(job.id);
    expect(rows.get(1)).toMatchObject({ result: 'skipped', result_code: 'occupancy_clash', reservation_id: null });
    expect(done.reconciliation!.items.find((i) => i.item === 'reservations_created')).toMatchObject({
      expected: done.reconciliation!.items.find((i) => i.item === 'reservations_created')!.actual + 1,
    });
    expect(done.reconciliation!.differences).toBe(1);
  }, 30_000);
});

describe('the rollback (block B25; ADR 0006)', () => {
  // DB-heavy integration test; under CI load up to ~16 s
  it('rolled-back reservations count in no report and no prediction; imported history does', async () => {
    const { r, job } = await prepared();
    const summary = async () => {
      const res = await r.admin.send('get', r.path('/reports/summary?from=2026-03-01&to=2026-10-31'));
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return LocationReport.parse(res.body).figures;
    };
    const done = await committed(r, job);
    // The imported history is real history: it is reported.
    expect((await summary()).booked).toBe(done.commit!.reservations.created);
    expect((await sendRollback(r, done, 'Wrong file')).status).toBe(202);
    expect(await commits.runRollback(r.scope, job.id)).toBe('rolled_back');
    // What the rollback cancelled never happened: no booking and no cancellation in the report.
    const after = await summary();
    expect(after.booked).toBe(0);
    expect(after.cancellations.count).toBe(0);
  }, 30_000);

  // DB-heavy integration test; under CI load up to ~16 s
  it('acceptance 2: reverts exactly its own changes; what a person changed is skipped and reported', async () => {
    const { r, guests, job } = await prepared({ dietary: true });
    const done = await committed(r, job);
    const rows = await recordsOf(job.id);
    // After the import a person moves R-4's reservation (its version changes) and books the R-6 guest again.
    await owner.query(`UPDATE reservation SET note = 'moved by staff', version = version + 1 WHERE id = $1`, [
      rows.get(4)!.reservation_id,
    ]);
    const smit = rows.get(6)!.guest_id!;
    const { rows: later } = await owner.query<{ id: string }>(
      `INSERT INTO reservation (organisation_id, location_id, start_at, business_date, time_zone, duration_min,
         party_size, zone_id, channel, source, guest_id)
       SELECT organisation_id, location_id, start_at + interval '7 days', business_date + 7, time_zone, duration_min,
         party_size, zone_id, 'counter', 'phone', guest_id FROM reservation WHERE id = $1 RETURNING id`,
      [rows.get(6)!.reservation_id],
    );
    // Someone else's reservation, untouched by the import.
    const before = await reservations(r);
    const staff = before.find((x) => x.id === later[0]!.id)!;

    const res = await sendRollback(r, done, 'Wrong export file');
    expect(res.status, JSON.stringify(res.body)).toBe(202);
    expect(ImportJob.parse(res.body).status).toBe('rolling_back');
    expect(await commits.runRollback(r.scope, job.id)).toBe('rolled_back');
    const state = await getJob(r, job.id);
    expect(state.status).toBe('rolled_back');
    expect(state.rollback).toMatchObject({
      reason: 'Wrong export file',
      rolledBackBy: r.adminId,
      skipped: 2,
      failed: 0,
    });

    const after = new Map((await reservations(r)).map((x) => [x.id, x]));
    // Imported reservations cancelled, their tables free; R-15 was already cancelled.
    expect(after.get(rows.get(1)!.reservation_id!)).toMatchObject({
      booking_status: 'cancelled',
      visit_status: 'expected',
    });
    expect(await activeAssignments(rows.get(1)!.reservation_id!)).toEqual([]);
    expect(after.get(rows.get(11)!.reservation_id!)).toMatchObject({
      booking_status: 'cancelled',
      visit_status: 'expected',
    });
    // The reservation the person changed stays as it is: skipped and reported.
    expect(after.get(rows.get(4)!.reservation_id!)).toMatchObject({ booking_status: 'confirmed' });
    // The staff reservation is untouched; the guest it belongs to is not archived.
    expect(after.get(staff.id)).toMatchObject({ booking_status: 'confirmed', version: staff.version });
    const { rows: smitRow } = await owner.query(`SELECT archived_at FROM guest WHERE id = $1`, [smit]);
    expect(smitRow[0].archived_at).toBeNull();
    // Other created guests are archived: hidden from search, still readable.
    const nieuw = rows.get(2)!.guest_id!;
    const { rows: nieuwRow } = await owner.query(`SELECT archived_at FROM guest WHERE id = $1`, [nieuw]);
    expect(nieuwRow[0].archived_at).not.toBeNull();
    const search = await r.admin.send('get', `/orgs/${r.scope.organisationId}/guests?q=Nieuwe`);
    expect(search.status).toBe(200);
    expect(search.body.items).toEqual([]);
    const read = await r.admin.send('get', `/orgs/${r.scope.organisationId}/guests/${nieuw}`);
    expect(read.status).toBe(200);
    expect(read.body.status).toBe('archived');
    // The filled dietary line is reverted; the merge is undone.
    const { rows: anna } = await owner.query(`SELECT notes FROM guest WHERE id = $1`, [guests.anna]);
    expect(anna[0].notes).toBeNull();
    const { rows: eva } = await owner.query(`SELECT merged_into_id FROM guest WHERE id = $1`, [guests.eva]);
    expect(eva[0].merged_into_id).toBeNull();

    const outcome = await recordsOf(job.id);
    expect(outcome.get(4)).toMatchObject({ rollback_result: 'skipped', rollback_code: 'reservation_changed' });
    expect(outcome.get(6)).toMatchObject({ rollback_result: 'skipped', rollback_code: 'guest_changed' });
    expect(outcome.get(1)).toMatchObject({ rollback_result: 'reverted' });

    // The report lists the skipped rows.
    const report = await r.admin.send('get', r.path(`/imports/${job.id}/report`));
    expect(report.status).toBe(200);
    const parsed = ImportReport.parse(report.body);
    expect(parsed.rows.filter((x) => x.rollback === 'skipped').map((x) => x.rowNumber)).toEqual([4, 6]);
    const { rows: audit } = await owner.query(
      `SELECT after_json, reason FROM audit_event WHERE entity_id = $1 AND action = 'import.rolled_back'`,
      [job.id],
    );
    expect(audit[0]).toMatchObject({ reason: 'Wrong export file', after_json: { status: 'rolled_back', skipped: 2 } });
    // A rolled-back import cannot be rolled back again.
    expect(err(await sendRollback(r, state)).code).toBe('IMPORT_ROLLED_BACK');
  }, 30_000);

  it.each([
    ['with location rows', true],
    ['with no location data (empty arrays)', false],
  ])(
    'a merge from before the late-cancellation counter, %s, is skipped and reported; the rest is reverted (ZC item 1)',
    async (_label, withLocations) => {
      const { r, guests, job } = await prepared();
      // With location data the merge audit has location rows (the counter is in them); without, empty arrays.
      for (const guestId of withLocations ? [guests.dirk, guests.eva] : []) {
        await owner.query(
          `INSERT INTO guest_location_data (guest_id, organisation_id, location_id, late_cancellations)
         VALUES ($1, $2, $3, 1)`,
          [guestId, r.scope.organisationId, r.scope.locationId],
        );
      }
      const done = await committed(r, job);
      // The import's merge (Eva into Dirk), audited as main's code wrote it: no format marker, location rows
      // (if any) without the counter.
      const { rows: merges } = await owner.query<{ id: string }>(
        'SELECT id FROM guest_merge WHERE source_guest_id = $1 AND undone_at IS NULL',
        [guests.eva],
      );
      expect(merges).toHaveLength(1);
      const mergeId = merges[0]!.id;
      const strip = (doc: string, field: string) =>
        `jsonb_set(${doc}, '{${field}}', (SELECT coalesce(jsonb_agg(e - 'lateCancellations'), '[]'::jsonb)
         FROM jsonb_array_elements(${doc}->'${field}') e))`;
      const updated = await owner.query(
        `UPDATE audit_event
          SET before_json = ${strip(strip('before_json', 'targetLocations'), 'sourceLocations')} - 'format',
              after_json = ${strip('after_json', 'targetLocations')}
        WHERE entity_id = $1 AND action = 'guest.merged'`,
        [mergeId],
      );
      expect(updated.rowCount).toBe(1);
      const { rows: mergeRows } = await owner.query<{ source_row: number }>(
        `SELECT source_row FROM provenance WHERE import_job_id = $1 AND merge_id = $2`,
        [job.id, mergeId],
      );
      expect(mergeRows).toHaveLength(1);
      const mergeRow = mergeRows[0]!.source_row;
      const rows = await recordsOf(job.id);

      expect((await sendRollback(r, done, 'Wrong export file')).status).toBe(202);
      // Not aborted: the rollback completes.
      expect(await commits.runRollback(r.scope, job.id)).toBe('rolled_back');
      const state = await getJob(r, job.id);
      expect(state.status).toBe('rolled_back');
      expect(state.rollback).toMatchObject({ skipped: 1, failed: 0 });

      // The merge stays (409 MERGE_UNDO_LEGACY inside), skipped and reported as merge_changed.
      const { rows: eva } = await owner.query(`SELECT merged_into_id FROM guest WHERE id = $1`, [guests.eva]);
      expect(eva[0].merged_into_id).toBe(guests.dirk);
      const { rows: merge } = await owner.query('SELECT undone_at FROM guest_merge WHERE id = $1', [mergeId]);
      expect(merge[0].undone_at).toBeNull();
      const outcome = await recordsOf(job.id);
      expect(outcome.get(mergeRow)).toMatchObject({ rollback_result: 'skipped', rollback_code: 'merge_changed' });
      // Every other row is rolled back as normal: nothing else skipped or failed.
      for (const [rowNumber, record] of outcome) {
        if (rowNumber === mergeRow) continue;
        expect(['reverted', 'unchanged', null], `row ${rowNumber}`).toContain(record.rollback_result);
      }
      expect(outcome.get(1)).toMatchObject({ rollback_result: 'reverted' });
      const after = new Map((await reservations(r)).map((x) => [x.id, x]));
      expect(after.get(rows.get(1)!.reservation_id!)).toMatchObject({ booking_status: 'cancelled' });

      // The report counts it and lists the row with its code.
      const report = await r.admin.send('get', r.path(`/imports/${job.id}/report`));
      expect(report.status).toBe(200);
      const parsed = ImportReport.parse(report.body);
      expect(parsed.rows.filter((x) => x.rollback === 'skipped').map((x) => x.rowNumber)).toEqual([mergeRow]);
      expect(parsed.rows.find((x) => x.rowNumber === mergeRow)).toMatchObject({
        rollback: 'skipped',
        rollbackCode: 'merge_changed',
      });
    },
    30_000,
  );

  // DB-heavy integration test; under CI load up to ~16 s
  it('only a committed import can be rolled back, with a reason', async () => {
    const { r, job } = await prepared();
    let res = await sendRollback(r, job);
    expect(err(res).code).toBe('IMPORT_NOT_COMMITTED');
    res = await sendRollback(r, job, '');
    expect(res.status).toBe(422);
  }, 30_000);
});

describe('the same file again (block B25, acceptance 3)', () => {
  // DB-heavy integration test; under CI load up to ~16 s
  it('is 409 DUPLICATE_IMPORT unless confirmed; reservation numbers already imported are skipped', async () => {
    const { r, guests, job } = await prepared();
    await committed(r, job);
    const second = await readyJob(deps(), r, guests);
    const res = await sendCommit(r, second);
    expect(res.status).toBe(409);
    expect(err(res).code).toBe('DUPLICATE_IMPORT');
    const done = await committed(r, second, { confirmDuplicate: true });
    expect(done.commit!.reservations.created).toBe(0);
    const rows = await recordsOf(second.id);
    expect(rows.get(1)).toMatchObject({ result: 'duplicate', result_code: 'already_imported' });
    expect(await reservations(r)).toHaveLength(12);
    const { rows: audit } = await owner.query(
      `SELECT after_json FROM audit_event WHERE entity_id = $1 AND action = 'import.started'`,
      [second.id],
    );
    expect(audit[0].after_json).toMatchObject({ duplicateOf: job.id });
  }, 30_000);

  // DB-heavy integration test; under CI load up to ~16 s
  it('a rolled-back import does not count', async () => {
    const { r, guests, job } = await prepared();
    const done = await committed(r, job);
    await sendRollback(r, done);
    expect(await commits.runRollback(r.scope, job.id)).toBe('rolled_back');
    const second = await readyJob(deps(), r, guests);
    const res = await sendCommit(r, second);
    expect(res.status, JSON.stringify(res.body)).toBe(202);
    expect(await commits.runCommit(r.scope, second.id)).toBe('committed');
    expect((await getJob(r, second.id)).commit!.reservations.created).toBe(12);
  }, 30_000);
});

describe('the report (block B25; IMPORT-PIPELINE § Import report)', () => {
  // DB-heavy integration test; under CI load up to ~16 s
  it('JSON with the figures and the rows that did not go through; CSV with every row, codes only', async () => {
    const { r, job } = await prepared();
    await committed(r, job);
    const res = await r.admin.send('get', r.path(`/imports/${job.id}/report`));
    expect(res.status).toBe(200);
    const report = ImportReport.parse(res.body);
    expect(report).toMatchObject({ importId: job.id, status: 'committed', filename: 'resolution.csv', rowsTotal: 4 });
    expect(report.mapping.entries).toHaveLength(10);
    expect(report.rows.map((x) => [x.rowNumber, x.result, x.code])).toEqual([
      [8, 'error', 'invalid'],
      [9, 'error', 'invalid'],
      [10, 'duplicate', 'in_file'],
      [12, 'error', 'invalid'],
    ]);
    expect(report.durationSeconds).not.toBeNull();

    const csv = await r.admin.send('get', r.path(`/imports/${job.id}/report?format=csv`));
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toMatch(/^text\/csv/);
    expect(csv.headers['content-disposition']).toBe(`attachment; filename="import-report-${job.id}.csv"`);
    const text = csv.text.replace(/^\uFEFF/, '');
    const lines = text.trim().split('\r\n');
    // FEAT-019 item 8: the headers in the language of the staff member (Dutch here); the cells stay codes.
    expect(lines[0]).toBe('Rij,Gast,Reservering,Resultaat,Code,Terugdraaien,Code terugdraaien');
    expect(lines).toHaveLength(17);
    // No personal data in the report: no name, email or phone of the file.
    expect(text).not.toMatch(/Anna|example\.test|\+316/);
  }, 30_000);
});

describe('the api runs the jobs itself (DR-103 a)', () => {
  it('a commit and its rollback finish without anyone running them', async () => {
    const runner = await startTestApp({
      url: tdb.appUrl,
      memberships: false,
      clock,
      imports: { store },
      apiJobs: true,
    });
    try {
      const { r, job } = await prepared();
      await requestCommit(r, job);
      const done = await eventually(async () => {
        const state = await getJob(r, job.id);
        expect(state.status).toBe('committed');
        return state;
      }, 30_000);
      await sendRollback(r, done);
      await eventually(async () => expect((await getJob(r, job.id)).status).toBe('rolled_back'), 30_000);
    } finally {
      await runner.close();
    }
  }, 90_000);
});
