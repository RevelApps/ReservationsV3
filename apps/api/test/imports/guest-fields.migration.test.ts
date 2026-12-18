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

// DR-189: migrations 20270104100000_import_row_notices (part 1) and
// 20270104110000_guest_country_birthday (part 2), MIGRATION-STANDARD.md:
//   - their checks hold: an ISO country, a whole birthday on a day the month
//     has (29 February allowed), the three import notices;
//   - their down steps run with data in place: the notices leave the stored
//     issue lists (the old check is back), the guest keeps everything but
//     the new columns; up applies again.

const FIRST = '20270104100000'; // the first DR-189 migration
// Later migrations step down first and come back after, as in the other migration tests.
const STEPS = readdirSync(resolve(__dirname, '../../../../db/migrations')).filter(
  (f) => f.endsWith('.sql') && f.slice(0, 14) >= FIRST,
).length;

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
let r: Restaurant;
const store = memoryObjectStore();
const clock = new FakeClock(new Date('2026-09-24T10:00:00Z'));
const deps = () => ({ db: worker, store, now: () => clock.now() });

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, imports: { store } });
  r = await restaurant(app, 'guest-fields-migration');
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

const columns = async () =>
  (
    await owner.query<{ c: string }>(
      `SELECT column_name AS c FROM information_schema.columns
       WHERE table_name = 'guest' AND column_name IN ('country', 'birth_month', 'birth_day') ORDER BY 1`,
    )
  ).rows.map((row) => row.c);
const issuesCheck = async () =>
  (
    await owner.query<{ d: string }>(
      `SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = 'import_record_issues_check'`,
    )
  ).rows[0]!.d;
const storedIssues = async (jobId: string) =>
  (
    await owner.query<{ issues: string[] }>(
      `SELECT issues FROM import_record WHERE import_job_id = $1 ORDER BY row_number`,
      [jobId],
    )
  ).rows.map((row) => [...row.issues].sort());

/** A dry run whose rows carry the three notices (invented data). */
async function withNotices(): Promise<string> {
  const file = [
    'Name;Email;Professional email;Country;Notes;Extra',
    'Ada Aal;ada@example.test;;Atlantis;;x',
    'Bob Bos;;office@example.test;NL;;',
    `Cas Cop;;office@example.test;NL;${'n'.repeat(3999)};lang`,
  ].join('\n');
  const job = await requestAnalysis(r, await uploaded(r, 'notices.csv', Buffer.from(file, 'utf8')));
  await runAnalysis({ ...deps(), ai: null }, r, job.id);
  const mapped = await saveMapping(r, await getJob(r, job.id), {
    mappings: [
      { sourceColumn: 'Name', targetField: 'guest.name' },
      { sourceColumn: 'Email', targetField: 'guest.email' },
      { sourceColumn: 'Professional email', targetField: 'guest.emailAlt' },
      { sourceColumn: 'Country', targetField: 'guest.country' },
      { sourceColumn: 'Notes', targetField: 'guest.notes' },
      { sourceColumn: 'Extra', targetField: 'guest.noteField' },
    ],
  });
  const requested = await requestDryRun(r, mapped);
  expect(await runDryRun(deps(), r, requested.id)).toBe('validated');
  return requested.id;
}

describe('DR-189 migrations: guest country and birthday, import notices', () => {
  it('their checks hold', async () => {
    const { rows } = await owner.query<{ id: string }>(
      `INSERT INTO guest (organisation_id, name, country, birth_month, birth_day, last_activity_at)
       VALUES ($1, 'Mia Mol', 'BE', 2, 29, now()) RETURNING id`,
      [r.scope.organisationId],
    );
    const id = rows[0]!.id;
    for (const [month, day] of [
      [4, null],
      [null, 3],
      [4, 31],
      [2, 30],
      [0, 1],
      [13, 1],
    ]) {
      await expect(
        owner.query('UPDATE guest SET birth_month = $2, birth_day = $3 WHERE id = $1', [id, month, day]),
      ).rejects.toThrow(/guest_birthday_check/);
    }
    for (const country of ['nl', 'NLD', 'N1']) {
      await expect(owner.query('UPDATE guest SET country = $2 WHERE id = $1', [id, country])).rejects.toThrow(
        /guest_country_check/,
      );
    }
    const check = await issuesCheck();
    for (const code of ['shared_value', 'ignored_value', 'too_long']) expect(check).toContain(code);
  });

  it('step down with data in place, then apply again', async () => {
    const jobId = await withNotices();
    expect(await storedIssues(jobId)).toEqual([['ignored_value'], ['shared_value'], ['shared_value', 'too_long']]);
    await withServerLock(async () => {
      for (let step = 0; step < STEPS; step++) dbmate(tdb.migrationUrl, 'rollback');
      expect(await columns()).toEqual([]);
      const old = await issuesCheck();
      for (const code of ['shared_value', 'ignored_value', 'too_long']) expect(old).not.toContain(code);
      expect(await storedIssues(jobId)).toEqual([[], [], []]);
      expect(
        (await owner.query(`SELECT name FROM guest WHERE organisation_id = $1`, [r.scope.organisationId])).rows,
      ).toEqual([{ name: 'Mia Mol' }]);
      dbmate(tdb.migrationUrl, 'up');
    });
    expect(await columns()).toEqual(['birth_day', 'birth_month', 'country']);
    expect(await issuesCheck()).toContain('too_long');
  }, 120_000);
});
