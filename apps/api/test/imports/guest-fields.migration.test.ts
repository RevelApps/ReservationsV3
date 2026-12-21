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

// DR-189: migrations 20270104100000_import_row_notices (part 1),
// 20270104110000_guest_country_birthday (part 2),
// 20270104120000_import_fill_notice and 20270104130000_import_computed_notice (20270104140000_import_tag_limit_notice,
// a later review fix, steps down first with the newer ones),
// MIGRATION-STANDARD.md:
//   - their checks hold: an ISO country, a whole birthday on a day the month
//     has (29 February allowed), the six import notices;
//   - their down steps run with data in place: the notices leave the stored
//     issue lists (the old check is back), the guest keeps everything but
//     the new columns; up applies again.

// The first and the newest DR-189 migration. Every migration newer than the newest steps down first and
// comes back with `up` (whatever other branches add after it), then DR-189's own step down one by one.
const FIRST = '20270104100000';
const NEWEST = '20270104130000';
const MIGRATIONS = readdirSync(resolve(__dirname, '../../../../db/migrations')).filter((f) => f.endsWith('.sql'));
const NEWER = MIGRATIONS.filter((f) => f.slice(0, 14) > NEWEST).length;
const OWN_STEPS = MIGRATIONS.filter((f) => f.slice(0, 14) >= FIRST && f.slice(0, 14) <= NEWEST).length;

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
// Codex round 2 on import-complete, point 5: the codes in the stored plans (plan_json.issues) and the job's notice
// counts (counts_json.notices) of the job.
const planCodes = async (jobId: string) =>
  (
    await owner.query<{ codes: string[] }>(
      `SELECT coalesce(jsonb_path_query_array(plan_json, '$.issues[*].code'), '[]') AS codes
       FROM import_record WHERE import_job_id = $1 ORDER BY row_number`,
      [jobId],
    )
  ).rows.flatMap((row) => row.codes);
const noticeCodes = async (jobId: string) =>
  (
    await owner.query<{ codes: string[] | null }>(
      `SELECT jsonb_path_query_array(counts_json, '$.notices[*].code') AS codes FROM import_job WHERE id = $1`,
      [jobId],
    )
  ).rows[0]!.codes;

/** A dry run whose rows carry the five notices (invented data). */
async function withNotices(): Promise<string> {
  const file = [
    'Name;Email;Professional email;Country;Notes;Extra;Tags',
    'Ada Aal;ada@example.test;;Atlantis;;x;',
    'Bob Bos;;office@example.test;NL;;;',
    `Cas Cop;;office@example.test;NL;${'n'.repeat(3999)};lang;`,
    // A later row of Ada: her notes already hold the note line, so these do not reach her.
    'Ada Aal;ada@example.test;;NL;Tweede notitie;;',
    // Zenchef's computed tag is left out.
    'Kim Kok;kim@example.test;;;;;Vaste gast',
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
      { sourceColumn: 'Tags', targetField: 'guest.tags' },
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
    for (const code of ['shared_value', 'ignored_value', 'too_long', 'not_filled', 'computed_value', 'tag_limit']) {
      expect(check).toContain(code);
    }
  });

  it('step down with data in place, then apply again', async () => {
    const jobId = await withNotices();
    expect(await storedIssues(jobId)).toEqual([
      ['ignored_value'],
      ['shared_value'],
      ['shared_value', 'too_long'],
      ['not_filled'],
      ['computed_value'],
    ]);
    // A tag_limit notice in a stored plan and in the job's counts (20270104140000), beside the ones above.
    await owner.query(
      `UPDATE import_record SET plan_json = jsonb_set(plan_json, '{issues}',
         coalesce(plan_json->'issues', '[]') || '[{"field": "guest.tags", "code": "tag_limit"}]')
       WHERE import_job_id = $1 AND row_number = 1`,
      [jobId],
    );
    await owner.query(
      `UPDATE import_job SET counts_json = jsonb_set(counts_json, '{notices}',
         coalesce(counts_json->'notices', '[]') || '[{"field": "guest.tags", "code": "tag_limit", "count": 1}]')
       WHERE id = $1`,
      [jobId],
    );
    for (const code of ['not_filled', 'computed_value', 'tag_limit', 'shared_value', 'ignored_value', 'too_long']) {
      expect(await planCodes(jobId)).toContain(code);
      expect(await noticeCodes(jobId)).toContain(code);
    }
    await withServerLock(async () => {
      for (let step = 0; step < NEWER; step++) dbmate(tdb.migrationUrl, 'rollback');
      // 20270104140000 is among the newer ones: tag_limit has left the plans and the counts.
      expect(await planCodes(jobId)).not.toContain('tag_limit');
      expect(await noticeCodes(jobId)).not.toContain('tag_limit');
      expect(await planCodes(jobId)).toContain('computed_value');
      // 20270104130000 first (the newest): only computed_value leaves the issue lists and the check.
      dbmate(tdb.migrationUrl, 'rollback');
      const newest = await issuesCheck();
      expect(newest).not.toContain('computed_value');
      expect(newest).toContain('not_filled');
      expect(await storedIssues(jobId)).toEqual([
        ['ignored_value'],
        ['shared_value'],
        ['shared_value', 'too_long'],
        ['not_filled'],
        [],
      ]);
      expect(await planCodes(jobId)).not.toContain('computed_value');
      expect(await noticeCodes(jobId)).not.toContain('computed_value');
      expect(await planCodes(jobId)).toContain('not_filled');
      // Then 20270104120000: only not_filled leaves them.
      dbmate(tdb.migrationUrl, 'rollback');
      const before = await issuesCheck();
      expect(before).not.toContain('not_filled');
      expect(before).toContain('too_long');
      expect(await storedIssues(jobId)).toEqual([
        ['ignored_value'],
        ['shared_value'],
        ['shared_value', 'too_long'],
        [],
        [],
      ]);
      expect(await planCodes(jobId)).not.toContain('not_filled');
      expect(await noticeCodes(jobId)).not.toContain('not_filled');
      expect(await planCodes(jobId)).toContain('shared_value');
      for (let step = 2; step < OWN_STEPS; step++) dbmate(tdb.migrationUrl, 'rollback');
      expect(await columns()).toEqual([]);
      const old = await issuesCheck();
      for (const code of ['shared_value', 'ignored_value', 'too_long']) expect(old).not.toContain(code);
      expect(await storedIssues(jobId)).toEqual([[], [], [], [], []]);
      // Final Codex review of 190009de, point 4: the part 1 and part 2 codes leave the stored plans and the job's
      // notice counts too, so the previous version never reads a code it does not know.
      for (const code of ['shared_value', 'ignored_value', 'too_long']) {
        expect(await planCodes(jobId)).not.toContain(code);
        expect(await noticeCodes(jobId)).not.toContain(code);
      }
      expect(
        (await owner.query(`SELECT name FROM guest WHERE organisation_id = $1`, [r.scope.organisationId])).rows,
      ).toEqual([{ name: 'Mia Mol' }]);
      dbmate(tdb.migrationUrl, 'up');
    });
    expect(await columns()).toEqual(['birth_day', 'birth_month', 'country']);
    expect(await issuesCheck()).toContain('computed_value');
    // The stored job and its rows still read after up/down/up.
    for (const path of [`/imports/${jobId}`, `/imports/${jobId}/exceptions`]) {
      const read = await r.admin.send('get', r.path(path));
      expect(read.status, `${path} ${JSON.stringify(read.body)}`).toBe(200);
    }
  }, 120_000);
});
