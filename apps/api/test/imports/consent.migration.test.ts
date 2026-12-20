import type { INestApplication } from '@nestjs/common';
import { createDatabase, type Database, memoryObjectStore } from '@guestit/backend';
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { FakeClock, startTestApp } from '../support/test-app';
import { dbmate, startTestDatabase, withServerLock, type TestDatabase } from '../support/test-database';
import { getJob, requestAnalysis, requestDryRun, runAnalysis, runDryRun, saveMapping, uploaded } from './imports-setup';

// DR-187 (review 2026-12-19, lead decision 2026-12-19): migrations
// 20270104000000_consent_import_rollback, 20270104010000_import_consent_date_cause,
// 20270104020000_import_consent_contact_cause,
// 20270104030000_import_consent_not_recorded_cause,
// 20270104040000_import_consent_opted_out_cause and
// 20270104050000_consent_event_import_job (review 2026-12-19), MIGRATION-STANDARD.md:
//   - their checks hold: the source `import_rollback`, the four consent causes,
//     the import job only on an import's or a rollback's event;
//   - their down steps run with data in place: the job column goes and the
//     events stay; each cause leaves the stored cause lists (the old check is
//     back), a rollback's withdrawal stays a withdrawal labelled `import`; up
//     applies again.

// The first and the newest consent migration. Every migration newer than the newest steps down first and
// comes back with `up` (whatever other branches add after it), then the consent steps down one by one.
const FIRST = '20270104000000';
const NEWEST = '20270104050000';
const MIGRATIONS = readdirSync(resolve(__dirname, '../../../../db/migrations')).filter((f) => f.endsWith('.sql'));
const NEWER = MIGRATIONS.filter((f) => f.slice(0, 14) > NEWEST).length;
const OWN_STEPS = MIGRATIONS.filter((f) => f.slice(0, 14) >= FIRST && f.slice(0, 14) <= NEWEST).length;
const CAUSES = ['consent_date_unreadable', 'consent_other_contact', 'consent_not_recorded', 'consent_opted_out'];

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
let r: Restaurant;
let anna: string;
const store = memoryObjectStore();
const clock = new FakeClock(new Date('2026-09-24T10:00:00Z'));
const deps = () => ({ db: worker, store, now: () => clock.now() });

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, imports: { store } });
  r = await restaurant(app, 'consent-migration');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  worker = createDatabase(tdb.appUrl, { maxConnections: 2 });
  const { rows } = await owner.query<{ id: string }>(
    `INSERT INTO guest (organisation_id, name, email) VALUES ($1, 'Anna de Vries', 'anna@example.test') RETURNING id`,
    [r.scope.organisationId],
  );
  anna = rows[0]!.id;
}, 180_000);

afterAll(async () => {
  await worker?.destroy();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

const constraint = async (name: string) =>
  (
    await owner.query<{ d: string }>(`SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = $1`, [
      name,
    ])
  ).rows[0]!.d;
const storedCauses = async (jobId: string) =>
  (
    await owner.query<{ causes: string[] }>(
      `SELECT causes FROM import_record WHERE import_job_id = $1 ORDER BY row_number`,
      [jobId],
    )
  ).rows.map((row) => row.causes);
// Codex round 2 on import-complete, point 4: the causes in the job's counts (counts_json.causes).
const countedCauses = async (jobId: string) =>
  (
    await owner.query<{ causes: string[] | null }>(
      `SELECT jsonb_path_query_array(counts_json, '$.causes[*].cause') AS causes FROM import_job WHERE id = $1`,
      [jobId],
    )
  ).rows[0]!.causes;
const withdrawals = async () =>
  (
    await owner.query<{ granted: boolean; source: string }>(
      `SELECT granted, source FROM consent_event WHERE guest_id = $1 ORDER BY occurred_at`,
      [anna],
    )
  ).rows;

const jobColumn = async () =>
  (
    await owner.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM information_schema.columns
       WHERE table_name = 'consent_event' AND column_name = 'import_job_id'`,
    )
  ).rows[0]!.n;

/** A dry run whose rows carry the four consent causes (invented data). */
async function withCauses(): Promise<string> {
  // Piet's earlier profile is archived (a rolled-back import) and had unsubscribed: his undated yes is not recorded.
  const { rows } = await owner.query<{ id: string }>(
    `INSERT INTO guest (organisation_id, name, email, archived_at)
     VALUES ($1, 'Piet Pan', 'piet@example.test', '2026-07-01T10:00:00Z') RETURNING id`,
    [r.scope.organisationId],
  );
  await owner.query(
    `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at, email_key, phone_key)
     VALUES ($1, $2, 'marketing', false, 'unsubscribe', '2026-06-01T10:00:00Z', (SELECT consent_email_key(email_key) FROM guest WHERE id = $2), (SELECT consent_phone_key(phone) FROM guest WHERE id = $2))`,
    [r.scope.organisationId, rows[0]!.id],
  );
  const file = [
    'Naam;E-mail;Telefoon;Nieuwsbrief;Opt-in datum',
    'Anna de Vries;anna@example.test;;ja;',
    'Ivo IJzer;ivo@example.test;;ja;gisteren',
    'Kees Kok;kees@example.test;+31612345001;nee;',
    'Lies Kok;;+31612345001;ja;',
    'Piet Pan;piet@example.test;;ja;',
  ].join('\n');
  const job = await requestAnalysis(r, await uploaded(r, 'consent.csv', Buffer.from(file, 'utf8')));
  await runAnalysis({ ...deps(), ai: null }, r, job.id);
  const mapped = await saveMapping(r, await getJob(r, job.id), {
    mappings: [
      { sourceColumn: 'Naam', targetField: 'guest.name' },
      { sourceColumn: 'E-mail', targetField: 'guest.email' },
      { sourceColumn: 'Telefoon', targetField: 'guest.phone' },
      { sourceColumn: 'Nieuwsbrief', targetField: 'guest.marketingConsent' },
      { sourceColumn: 'Opt-in datum', targetField: 'guest.marketingConsentAt' },
    ],
  });
  const requested = await requestDryRun(r, mapped);
  expect(await runDryRun(deps(), r, requested.id)).toBe('validated');
  return requested.id;
}

describe('DR-187 migrations: the rollback withdrawal and the consent causes', () => {
  it('their checks hold', async () => {
    expect(await constraint('consent_event_source_check')).toContain('import_rollback');
    const causes = await constraint('import_record_causes_check');
    for (const cause of CAUSES) expect(causes).toContain(cause);
    await expect(
      owner.query(
        `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at, email_key, phone_key)
         VALUES ($1, $2, 'marketing', false, 'rollback', now(), (SELECT consent_email_key(email_key) FROM guest WHERE id = $2), (SELECT consent_phone_key(phone) FROM guest WHERE id = $2))`,
        [r.scope.organisationId, anna],
      ),
    ).rejects.toThrow(/consent_event_source_check/);
    // Only an import's event or its rollback's withdrawal names an import job.
    await expect(
      owner.query(
        `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at, import_job_id, email_key, phone_key)
         VALUES ($1, $2, 'marketing', true, 'staff', now(), $3, (SELECT consent_email_key(email_key) FROM guest WHERE id = $2), (SELECT consent_phone_key(phone) FROM guest WHERE id = $2))`,
        [r.scope.organisationId, anna, r.scope.organisationId],
      ),
    ).rejects.toThrow(/consent_event_import_job_check/);
  });

  it('step down with data in place, then apply again', async () => {
    const jobId = await withCauses();
    await owner.query(
      `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at, import_job_id, email_key, phone_key)
       VALUES ($1, $2, 'marketing', true, 'import', '2026-01-01T10:00:00Z', $3, (SELECT consent_email_key(email_key) FROM guest WHERE id = $2), (SELECT consent_phone_key(phone) FROM guest WHERE id = $2)),
              ($1, $2, 'marketing', false, 'import_rollback', '2026-02-01T10:00:00Z', $3, (SELECT consent_email_key(email_key) FROM guest WHERE id = $2), (SELECT consent_phone_key(phone) FROM guest WHERE id = $2))`,
      [r.scope.organisationId, anna, jobId],
    );
    expect(await storedCauses(jobId)).toEqual([
      ['consent_not_recorded'],
      ['consent_date_unreadable'],
      [],
      ['consent_other_contact'],
      ['consent_opted_out'],
    ]);
    // The job's counts hold the four causes (only those: the last one to leave leaves an empty list).
    await owner.query(
      `UPDATE import_job SET counts_json = jsonb_set(counts_json, '{causes}', $2::jsonb) WHERE id = $1`,
      [jobId, JSON.stringify(CAUSES.map((cause) => ({ cause, count: 1 })))],
    );
    expect(await countedCauses(jobId)).toEqual(CAUSES);
    await withServerLock(async () => {
      for (let step = 0; step < NEWER; step++) dbmate(tdb.migrationUrl, 'rollback');
      // 20270104050000 first (the newest): the job column goes, the events stay as they were.
      dbmate(tdb.migrationUrl, 'rollback');
      expect(await jobColumn()).toBe(0);
      expect(await withdrawals()).toEqual([
        { granted: true, source: 'import' },
        { granted: false, source: 'import_rollback' },
      ]);
      // 20270104040000: only consent_opted_out leaves the cause lists and the check.
      dbmate(tdb.migrationUrl, 'rollback');
      const newest = await constraint('import_record_causes_check');
      expect(newest).not.toContain('consent_opted_out');
      expect(newest).toContain('consent_not_recorded');
      expect(await storedCauses(jobId)).toEqual([
        ['consent_not_recorded'],
        ['consent_date_unreadable'],
        [],
        ['consent_other_contact'],
        [],
      ]);
      expect(await countedCauses(jobId)).toEqual(CAUSES.slice(0, 3));
      // 20270104030000: consent_not_recorded leaves.
      dbmate(tdb.migrationUrl, 'rollback');
      const before = await constraint('import_record_causes_check');
      expect(before).not.toContain('consent_not_recorded');
      expect(before).toContain('consent_other_contact');
      expect(await storedCauses(jobId)).toEqual([[], ['consent_date_unreadable'], [], ['consent_other_contact'], []]);
      expect(await countedCauses(jobId)).toEqual(['consent_date_unreadable', 'consent_other_contact']);
      for (let step = 3; step < OWN_STEPS; step++) dbmate(tdb.migrationUrl, 'rollback');
      const old = await constraint('import_record_causes_check');
      for (const cause of CAUSES) expect(old).not.toContain(cause);
      expect(await storedCauses(jobId)).toEqual([[], [], [], [], []]);
      expect(await countedCauses(jobId)).toEqual([]);
      // The withdrawal stays a withdrawal, labelled by the process that made it.
      expect(await constraint('consent_event_source_check')).not.toContain('import_rollback');
      expect(await withdrawals()).toEqual([
        { granted: true, source: 'import' },
        { granted: false, source: 'import' },
      ]);
      dbmate(tdb.migrationUrl, 'up');
    });
    expect(await constraint('consent_event_source_check')).toContain('import_rollback');
    expect(await jobColumn()).toBe(1);
    const after = await constraint('import_record_causes_check');
    for (const cause of CAUSES) expect(after).toContain(cause);
  }, 120_000);
});
