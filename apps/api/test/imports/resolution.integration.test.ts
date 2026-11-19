import type { INestApplication } from '@nestjs/common';
import { ErrorEnvelope, type ImportJob, ImportJob as ImportJobSchema, type ImportPreview } from '@guestit/contracts';
import { createDatabase, type Database, memoryObjectStore } from '@guestit/backend';
import { Client } from 'pg';
import type request from 'supertest';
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

// Block B24 — import: identity resolution, validation and the dry run
// (AIMIG-005..009, IMPORT-003..005; DR-102) against a real database, with the
// synthetic fixture fixtures/resolution.csv (DR-101 b) and six existing
// profiles it meets:
//   - acceptance 1: linking needs unambiguous evidence (an exact email or
//     phone of one profile); two existing profiles are never merged
//     automatically — only a person's decision with guest.merge plans it;
//   - acceptance 2: conflicting evidence is a conflict, never a choice;
//   - acceptance 3: a dry run (and every decision) changes no domain row —
//     a before/after comparison of every table outside the import;
//   - acceptance 4: the preview is the count of the stored plans, also after
//     decisions (block B25 carries out exactly these plans);
//   - acceptance 5: without the explicit permission no dietary value is
//     planned; with it, it is recorded on the job (security file: who may);
//   - acceptance 6 (10,000 rows within 120 s): resolution.performance.test.ts.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
let r: Restaurant;
let guests: Awaited<ReturnType<typeof seedResolutionGuests>>;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const store = memoryObjectStore();
const err = (res: request.Response) => ErrorEnvelope.parse(res.body).error;
const deps = () => ({ db: worker, store, now: () => clock.now() });

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, imports: { store } });
  r = await restaurant(app, 'resolution-a');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  worker = createDatabase(tdb.appUrl, { maxConnections: 2 });
  guests = await seedResolutionGuests(owner, r);
  // K2 is blocked on 18 October from 18:30 to 21:00 local time (row R-16 asks for it at 19:00).
  await owner.query(
    `INSERT INTO table_block (organisation_id, location_id, table_id, starts_at, ends_at, reason)
     VALUES ($1, $2, $3, '2026-10-18T16:30:00Z', '2026-10-18T19:00:00Z', 'private_hire')`,
    [r.scope.organisationId, r.scope.locationId, r.k2.id],
  );
}, 180_000);

afterAll(async () => {
  await worker?.destroy();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

/** Upload, analyse without AI, save the fixture's mapping. */
async function mapped(name = 'resolution.csv', mapping: object = RESOLUTION_MAPPING): Promise<ImportJob> {
  const job = await requestAnalysis(r, await uploaded(r, name, fixture(name)));
  await runAnalysis({ db: worker, store, ai: null }, r, job.id);
  return saveMapping(r, await getJob(r, job.id), mapping as Parameters<typeof saveMapping>[2]);
}

async function dryRun(job: ImportJob, body: object = {}): Promise<ImportJob> {
  const requested = await requestDryRun(r, job, body);
  expect(requested.status).toBe('validating');
  expect(await runDryRun(deps(), r, job.id)).toBe('validated');
  return getJob(r, job.id);
}

async function records(jobId: string, run?: number) {
  const { rows } = await owner.query<{
    row_number: number;
    group_key: string | null;
    guest_action: string;
    reservation_action: string;
    causes: string[];
    issues: string[];
    plan_json: {
      guest: { guestId: string | null; mergeGuestId: string | null; fill: string[]; dietary: boolean };
      reservation: { tableId: string | null; zoneId: string | null; history: boolean; at: string | null };
    };
    run: number;
  }>(
    `SELECT row_number, group_key, guest_action, reservation_action, causes, issues, plan_json, run
     FROM import_record WHERE import_job_id = $1 AND ($2::int IS NULL OR run = $2) ORDER BY run, row_number`,
    [jobId, run ?? null],
  );
  return rows;
}

const byRow = (rows: Awaited<ReturnType<typeof records>>) => new Map(rows.map((row) => [row.row_number, row]));

/** Every table outside the import and the request bookkeeping, as one fingerprint per table. */
async function domainFingerprint(): Promise<Record<string, string>> {
  const skip = new Set([
    'import_job',
    'import_source',
    'import_mapping',
    'import_record',
    'entity_resolution_candidate',
    'audit_event',
    'idempotency_record',
    'session',
    'auth_attempt',
    'public_request',
    'schema_migrations',
  ]);
  const { rows } = await owner.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`,
  );
  const result: Record<string, string> = {};
  for (const { table_name } of rows) {
    if (skip.has(table_name) || table_name.startsWith('audit_event_')) continue;
    const { rows: hash } = await owner.query<{ h: string | null }>(
      `SELECT md5(string_agg(t::text, '|' ORDER BY t::text)) AS h FROM "${table_name}" t`,
    );
    result[table_name] = hash[0]!.h ?? 'empty';
  }
  return result;
}

describe('the dry run (block B24)', () => {
  it('needs a saved, complete mapping; a dry run is queued and audited', async () => {
    const job = await requestAnalysis(r, await uploaded(r, 'resolution.csv', fixture('resolution.csv')));
    await runAnalysis({ db: worker, store, ai: null }, r, job.id);
    const analysed = await getJob(r, job.id);
    let res = await sendDryRun(r, analysed);
    expect(res.status).toBe(409);
    expect(err(res).code).toBe('IMPORT_NOT_MAPPED');
    const partial = await saveMapping(r, analysed, {
      mappings: [{ sourceColumn: 'Datum', targetField: 'reservation.date' }],
    });
    res = await sendDryRun(r, partial);
    expect(res.status).toBe(409);
    expect(err(res).code).toBe('IMPORT_MAPPING_INCOMPLETE');

    const full = await saveMapping(r, partial, RESOLUTION_MAPPING);
    const requested = await requestDryRun(r, full);
    expect(requested.status).toBe('validating');
    res = await sendDryRun(r, requested);
    expect(res.status).toBe(409);
    expect(err(res).code).toBe('IMPORT_BUSY');
    const { rows } = await owner.query(
      `SELECT action, after_json FROM audit_event WHERE entity_id = $1 AND action = 'import.dry_run_requested'`,
      [job.id],
    );
    expect(rows[0].after_json).toMatchObject({ occupancy: 'without_table', dietaryLawfulBasis: null });
  });

  it('plans every row: groups, matches, conflicts, times, tables, clashes, duplicates and invalid rows', async () => {
    const job = await dryRun(await mapped());
    expect(job.status).toBe('validated');
    const preview = job.preview!;
    expect(preview).toMatchObject({
      run: 1,
      occupancy: 'without_table',
      records: 16,
      invalid: 3,
      pending: 4,
      ready: false,
      mappedAutomatically: 0,
      guests: { new: 6, existing: 1, updated: 0, merged: 0, contactOnly: 1, possibleDuplicates: 2 },
      reservations: { importable: 8, withoutTable: 3, history: 1, duplicate: 1, skipped: 0 },
      dietary: { included: false, lawfulBasis: null, grantedBy: null },
    });
    expect(preview.causes).toEqual([
      { cause: 'identity_conflict', count: 2 },
      { cause: 'identity_ambiguous', count: 1 },
      { cause: 'ambiguous_time', count: 1 },
      { cause: 'invalid', count: 3 },
      { cause: 'duplicate', count: 1 },
      { cause: 'occupancy_clash', count: 2 },
      { cause: 'table_not_found', count: 1 },
      { cause: 'service_time_conflict', count: 1 },
      { cause: 'dietary_skipped', count: 2 },
    ]);
    expect(preview.statusConversions).toEqual([
      { from: 'Bevestigd', to: 'confirmed', count: 13 },
      { from: 'Aanvraag', to: 'request', count: 1 },
      { from: 'Geannuleerd', to: 'cancelled', count: 1 },
    ]);
    expect(preview.unmappedValues).toEqual([{ field: 'reservation.status', value: 'Misschien', count: 1 }]);

    const rows = byRow(await records(job.id));
    // R-1: Anna's email and phone name one profile — linked automatically (HIGH).
    expect(rows.get(1)).toMatchObject({ guest_action: 'existing', reservation_action: 'create', group_key: 'g1' });
    expect(rows.get(1)!.plan_json.guest.guestId).toBe(guests.anna);
    expect(rows.get(1)!.plan_json.reservation.tableId).toBe(r.k1.id);
    expect(rows.get(1)!.causes).toEqual(['dietary_skipped']);
    // R-2 and R-3 are one new guest (same email); R-2 wants K1 while R-1 holds it.
    expect(rows.get(2)).toMatchObject({
      guest_action: 'new',
      reservation_action: 'create_without_table',
      group_key: 'g2',
    });
    expect(rows.get(2)!.causes).toEqual(['occupancy_clash']);
    expect(rows.get(3)).toMatchObject({ guest_action: 'new', group_key: 'g2' });
    // Acceptance 2: conflicting evidence is a conflict, never a choice.
    expect(rows.get(4)).toMatchObject({ guest_action: 'pending', reservation_action: 'pending' });
    expect(rows.get(4)!.causes).toEqual(['identity_conflict']);
    expect(rows.get(5)!.causes).toEqual(['identity_conflict']);
    expect(rows.get(6)!.causes).toEqual(['identity_ambiguous']);
    // R-7: 02:30 on the night the clocks go back exists twice, outside every service.
    expect(rows.get(7)).toMatchObject({ guest_action: 'new', reservation_action: 'pending' });
    expect(rows.get(7)!.causes).toEqual(['ambiguous_time', 'service_time_conflict']);
    // R-8: 02:30 on the night the clocks go forward does not exist; R-9 bad party; R-12 unmapped status.
    expect(rows.get(8)).toMatchObject({ reservation_action: 'error', issues: ['nonexistent_time'] });
    expect(rows.get(9)).toMatchObject({ reservation_action: 'error', issues: ['invalid_value'] });
    expect(rows.get(12)).toMatchObject({ reservation_action: 'error', issues: ['unmapped_value'] });
    // R-10 repeats R-1's number: a duplicate; its guest is Anna again.
    expect(rows.get(10)).toMatchObject({ reservation_action: 'duplicate', guest_action: 'existing', group_key: 'g1' });
    // R-11: history, on a table the location does not have.
    expect(rows.get(11)).toMatchObject({ reservation_action: 'create_without_table' });
    expect(rows.get(11)!.plan_json.reservation.history).toBe(true);
    expect(rows.get(11)!.causes).toEqual(['table_not_found']);
    // R-13: no email or phone — the contact stays on the reservation.
    expect(rows.get(13)).toMatchObject({ guest_action: 'contact_only', reservation_action: 'create', group_key: null });
    // R-14: a zone name: the zone, no table, no notice.
    expect(rows.get(14)!.plan_json.reservation).toMatchObject({ tableId: null, zoneId: r.serre.id });
    expect(rows.get(14)!.causes).toEqual([]);
    // R-15 is cancelled (holds no table); R-16 asks for K2 while it is blocked.
    expect(rows.get(15)).toMatchObject({ reservation_action: 'create' });
    expect(rows.get(16)).toMatchObject({ reservation_action: 'create_without_table', causes: ['occupancy_clash'] });

    // Acceptance 1: the automatic link is recorded with its signals; conflicts wait for a person.
    const { rows: candidates } = await owner.query(
      `SELECT group_key, candidate_guest_id, signals, level, decision FROM entity_resolution_candidate
       WHERE import_job_id = $1 ORDER BY group_key, candidate_guest_id`,
      [job.id],
    );
    expect(candidates.find((c) => c.group_key === 'g1')).toMatchObject({
      candidate_guest_id: guests.anna,
      signals: ['email', 'phone'],
      level: 'high',
      decision: 'auto_merged',
    });
    const g5 = candidates.filter((c) => c.group_key === 'g5');
    expect(g5.map((c) => c.candidate_guest_id).sort()).toEqual([guests.dirk, guests.eva].sort());
    expect(g5.every((c) => c.decision === 'pending' && c.level === 'medium')).toBe(true);
    expect(candidates.filter((c) => c.group_key === 'g6')).toHaveLength(2);
  });

  it('acceptance 3: a dry run and the decisions on it change no domain row', async () => {
    const job = await mapped();
    const requested = await requestDryRun(r, job);
    const before = await domainFingerprint();
    expect(await runDryRun(deps(), r, requested.id)).toBe('validated');
    const validated = await getJob(r, job.id);
    const exceptions = await exceptionsOf(r, job.id, '?cause=identity_conflict');
    const g5 = exceptions.items.find((i) => i.rowNumber === 5)!;
    const res = await sendResolve(r, validated, [
      { kind: 'identity', group: g5.group, resolution: 'merge', guestId: guests.dirk, mergeGuestId: guests.eva },
    ]);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const after = await domainFingerprint();
    expect(after).toEqual(before);
    // The merge is only planned: both profiles are still live.
    const { rows } = await owner.query(`SELECT id FROM guest WHERE id = ANY($1) AND merged_into_id IS NULL`, [
      [guests.dirk, guests.eva],
    ]);
    expect(rows).toHaveLength(2);
  });

  it('lists the exceptions by cause, with the candidates and the readings, page by page', async () => {
    const job = await dryRun(await mapped());
    const all = await exceptionsOf(r, job.id);
    expect(all.run).toBe(1);
    expect(all.items.map((i) => [i.rowNumber, i.cause])).toEqual([
      [1, 'dietary_skipped'],
      [2, 'occupancy_clash'],
      [3, 'dietary_skipped'],
      [4, 'identity_conflict'],
      [5, 'identity_conflict'],
      [6, 'identity_ambiguous'],
      [7, 'ambiguous_time'],
      [8, 'invalid'],
      [9, 'invalid'],
      [10, 'duplicate'],
      [11, 'table_not_found'],
      [12, 'invalid'],
      [16, 'occupancy_clash'],
    ]);
    const chloe = all.items.find((i) => i.rowNumber === 4)!;
    expect(chloe.contact).toEqual({ name: 'Chloé Martin', email: 'chloe@new.example.test', phone: '+31623456789' });
    expect(chloe.candidates).toEqual([
      expect.objectContaining({ guestId: guests.chloe, name: 'Chloé Martin', signals: ['phone'], decision: 'pending' }),
    ]);
    const night = all.items.find((i) => i.rowNumber === 7)!;
    expect(night.occurrences).toEqual([
      { occurrence: 'first', at: '2026-10-25T00:30:00.000Z' },
      { occurrence: 'second', at: '2026-10-25T01:30:00.000Z' },
    ]);
    expect(all.items.find((i) => i.rowNumber === 8)!.issues).toEqual([
      { field: 'reservation.time', code: 'nonexistent_time' },
    ]);

    const first = await exceptionsOf(r, job.id, '?cause=invalid&limit=2');
    expect(first.items.map((i) => i.rowNumber)).toEqual([8, 9]);
    expect(first.next).toBe(9);
    const second = await exceptionsOf(r, job.id, `?cause=invalid&limit=2&after=${first.next}`);
    expect(second.items.map((i) => i.rowNumber)).toEqual([12]);
    expect(second.next).toBeNull();
  });

  it('decisions settle every pending row; the preview follows the plans (acceptance 4)', async () => {
    let job = await dryRun(await mapped());
    const exceptions = await exceptionsOf(r, job.id);
    const group = (row: number) => exceptions.items.find((i) => i.rowNumber === row)!.group!;
    const night = exceptions.items.find((i) => i.rowNumber === 7)!;
    const res = await sendResolve(r, job, [
      { kind: 'identity', group: group(4), resolution: 'link', guestId: guests.chloe },
      { kind: 'identity', group: group(5), resolution: 'merge', guestId: guests.dirk, mergeGuestId: guests.eva },
      { kind: 'identity', group: group(6), resolution: 'new' },
      { kind: 'time', recordId: night.recordId, occurrence: 'second' },
    ]);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    job = ImportJobSchema.parse(res.body);
    expect(job.preview).toMatchObject({
      pending: 0,
      ready: true,
      guests: { new: 7, existing: 2, merged: 1 },
      reservations: { importable: 12 },
    });
    const rows = byRow(await records(job.id));
    expect(rows.get(4)).toMatchObject({ guest_action: 'existing', reservation_action: 'create' });
    expect(rows.get(4)!.plan_json.guest.guestId).toBe(guests.chloe);
    expect(rows.get(5)).toMatchObject({ guest_action: 'merge' });
    expect(rows.get(5)!.plan_json.guest).toMatchObject({ guestId: guests.dirk, mergeGuestId: guests.eva });
    expect(rows.get(6)).toMatchObject({ guest_action: 'new' });
    expect(rows.get(7)!.plan_json.reservation.at).toBe('2026-10-25T01:30:00.000Z');

    // The preview is exactly the count of the stored plans.
    const all = await records(job.id);
    const placed = all.filter((x) => ['create', 'create_without_table'].includes(x.reservation_action));
    expect(job.preview!.reservations.importable).toBe(placed.length);
    expect(job.preview!.guests.new).toBe(
      new Set(all.filter((x) => x.guest_action === 'new').map((x) => x.group_key)).size,
    );
    expect(job.preview!.invalid).toBe(all.filter((x) => x.causes.includes('invalid')).length);

    const decided = await exceptionsOf(r, job.id, '?cause=identity_conflict');
    expect(decided.items.find((i) => i.rowNumber === 5)!.resolution).toBe('merge');
    const { rows: audit } = await owner.query(
      `SELECT after_json FROM audit_event WHERE entity_id = $1 AND action = 'import.resolved'`,
      [job.id],
    );
    expect(audit[0].after_json).toEqual({ run: 1, identity: 3, merges: 1, times: 1, pending: 0 });
  });

  it('refuses decisions that do not fit the row: unknown group, a profile not pointed at, a decided link, one reading', async () => {
    const job = await dryRun(await mapped());
    const exceptions = await exceptionsOf(r, job.id);
    const g4 = exceptions.items.find((i) => i.rowNumber === 4)!;
    const single = exceptions.items.find((i) => i.rowNumber === 2)!;
    const cases: [object, string][] = [
      [{ kind: 'identity', group: 'g999', resolution: 'new' }, 'IMPORT_UNKNOWN_GROUP'],
      [{ kind: 'identity', group: 'g1', resolution: 'new' }, 'IMPORT_UNKNOWN_GROUP'],
      [{ kind: 'identity', group: g4.group, resolution: 'link', guestId: guests.anna }, 'IMPORT_INVALID_DECISION'],
      [{ kind: 'identity', group: g4.group, resolution: 'link' }, 'IMPORT_INVALID_DECISION'],
      [{ kind: 'identity', group: g4.group, resolution: 'new', guestId: guests.chloe }, 'IMPORT_INVALID_DECISION'],
      [{ kind: 'time', recordId: single.recordId, occurrence: 'first' }, 'IMPORT_INVALID_DECISION'],
      [{ kind: 'time', recordId: '0192f0a0-0000-7000-8000-000000000000', occurrence: 'first' }, 'IMPORT_UNKNOWN_ROW'],
    ];
    for (const [decision, code] of cases) {
      const res = await sendResolve(r, job, [decision]);
      expect(res.status, JSON.stringify(decision)).toBe(422);
      expect(err(res).code).toBe(code);
    }
    const stale = await sendResolve(r, { ...job, version: job.version - 1 }, [
      { kind: 'identity', group: g4.group, resolution: 'new' },
    ]);
    expect(stale.status).toBe(409);
    expect(err(stale).code).toBe('STALE_VERSION');
    // Nothing of the refused decisions was stored.
    expect((await getJob(r, job.id)).preview!.pending).toBe(4);
  });

  it('acceptance 5: dietary values only with the permission, recorded on the job', async () => {
    const without = await dryRun(await mapped());
    const plain = byRow(await records(without.id));
    expect(plain.get(1)!.plan_json.guest.dietary).toBe(false);
    expect(plain.get(3)!.plan_json.guest.dietary).toBe(false);

    const job = await dryRun(await mapped(), { dietary: { lawfulBasis: 'consent' } });
    expect(job.preview!.dietary).toMatchObject({
      included: true,
      lawfulBasis: 'consent',
      note: null,
      grantedBy: r.adminId,
      grantedAt: clock.now().toISOString(),
    });
    expect(job.preview!.causes.find((c) => c.cause === 'dietary_skipped')).toBeUndefined();
    const rows = byRow(await records(job.id));
    // Anna exists: her notes get the dietary line, an update; the new guest of R-3 gets it at creation.
    expect(rows.get(1)).toMatchObject({ guest_action: 'update' });
    expect(rows.get(1)!.plan_json.guest).toMatchObject({ fill: ['dietary'], dietary: true });
    expect(rows.get(3)!.plan_json.guest.dietary).toBe(true);
    expect(job.preview!.guests.updated).toBe(1);
    const { rows: audit } = await owner.query(
      `SELECT actor_id, after_json FROM audit_event WHERE entity_id = $1 AND action = 'import.dry_run_requested'`,
      [job.id],
    );
    expect(audit[0]).toMatchObject({ actor_id: r.adminId, after_json: { dietaryLawfulBasis: 'consent' } });

    // Another basis must be named.
    const res = await sendDryRun(r, job, { dietary: { lawfulBasis: 'other' } });
    expect(res.status).toBe(422);
    // A dry run without it withdraws the permission for the next run.
    const again = await dryRun(job);
    expect(again.preview!.dietary).toMatchObject({ included: false, lawfulBasis: null, grantedBy: null });
  });

  it('occupancy choice skip: a clashing reservation is not imported', async () => {
    const job = await dryRun(await mapped(), { occupancy: 'skip' });
    const rows = byRow(await records(job.id));
    expect(rows.get(2)!.reservation_action).toBe('skip');
    expect(rows.get(16)!.reservation_action).toBe('skip');
    expect(job.preview!.reservations).toMatchObject({ importable: 6, skipped: 2, withoutTable: 1 });
  });

  it('a new dry run gets the next number, earlier runs stay; mapping again makes the preview stale', async () => {
    const first = await dryRun(await mapped());
    const second = await dryRun(first);
    expect(second.preview!.run).toBe(2);
    const all = await records(first.id);
    expect(all.filter((x) => x.run === 1)).toHaveLength(16);
    expect(all.filter((x) => x.run === 2)).toHaveLength(16);
    expect((await exceptionsOf(r, first.id)).run).toBe(2);

    const remapped = await saveMapping(r, second, {
      ...RESOLUTION_MAPPING,
      valueMappings: [
        ...RESOLUTION_MAPPING.valueMappings,
        { sourceColumn: 'Status', sourceValue: 'Misschien', targetValue: 'request' },
      ],
    });
    expect(remapped.status).toBe('mapped');
    const res = await r.admin.send('get', r.path(`/imports/${first.id}/exceptions`));
    expect(res.status).toBe(409);
    expect(err(res).code).toBe('IMPORT_NO_DRY_RUN');
    const third = await dryRun(remapped);
    expect(third.preview).toMatchObject({ run: 3, invalid: 2, unmappedValues: [] });
  });

  it('a file that disappeared fails the dry run once, without touching anything', async () => {
    const job = await mapped();
    await requestDryRun(r, job);
    const { rows } = await owner.query<{ file_ref: string }>(
      `SELECT file_ref FROM import_source WHERE import_job_id = $1`,
      [job.id],
    );
    await store.remove('quarantine', rows[0]!.file_ref);
    expect(await runDryRun(deps(), r, job.id)).toBe('failed');
    expect(await getJob(r, job.id)).toMatchObject({ status: 'failed', failure: 'file_missing' });
    expect(await records(job.id)).toEqual([]);
    expect(await runDryRun(deps(), r, job.id)).toBe('skipped');
  });

  it('logs no value from the file', async () => {
    const job = await mapped();
    await requestDryRun(r, job);
    const logs: string[] = [];
    await runDryRun({ ...deps(), logs }, r, job.id);
    const text = logs.join('\n');
    expect(text).toContain('import dry run finished');
    expect(text).not.toMatch(/anna|Anna|example\.test|3161|Notenallergie|Chlo/);
  });
});

export type { ImportPreview };
