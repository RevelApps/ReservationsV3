import type { INestApplication } from '@nestjs/common';
import { anonymiseOrganisation, createDatabase, type Database, memoryObjectStore } from '@guestit/backend';
import { Guest } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ImportCommitService } from '../../src/modules/import/import-commit.service';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import {
  exceptionsOf,
  getJob,
  requestAnalysis,
  requestCommit,
  requestDryRun,
  runAnalysis,
  runDryRun,
  saveMapping,
  sendCommit,
  sendDryRun,
  sendResolve,
  sendRollback,
  uploaded,
} from './imports-setup';

// Final Codex review of 190009de, point 2 (DR-194): anonymising a guest, by staff or by the retention job,
// redacts the import rows of that guest and its merge family — every dry run of the job, committed or not —
// so no allergy, diet, name or contact stays in import_record. The job's figures stay as they were.
// Invented data.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
let commits: ImportCommitService;
const clock = new FakeClock(new Date('2026-12-21T10:00:00.000Z'));
const store = memoryObjectStore();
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

const FILE = [
  'Naam;E-mail;Telefoon;Notitie;Verjaardag;Allergieën;Allergie notitie;Dieet',
  'Anna Pinda;anna.erase@example.test;+31612345001;Annanotitie;1990-03-14;Pinda, Gluten;Ernstig allergisch;Veganistisch',
  'Bram Blijft;bram.stays@example.test;;;;;;',
].join('\n');
const MAPPINGS = [
  ['Naam', 'guest.name'],
  ['E-mail', 'guest.email'],
  ['Telefoon', 'guest.phone'],
  ['Notitie', 'guest.notes'],
  ['Verjaardag', 'guest.birthday'],
  ['Allergieën', 'guest.allergens'],
  ['Allergie notitie', 'guest.allergyText'],
  ['Dieet', 'guest.dietary'],
].map(([sourceColumn, targetField]) => ({ sourceColumn: sourceColumn!, targetField: targetField! }));
const ANNA = /anna|pinda|peanuts|gluten|ernstig|veganistisch|612345001|1990-03-14/i;

/** A file with an allergy, dry-run twice (two runs of records) with the dietary permission. */
async function validated(r: Restaurant) {
  const analysed = await requestAnalysis(r, await uploaded(r, 'file.csv', Buffer.from(FILE, 'utf8')));
  await runAnalysis({ ...deps(), ai: null }, r, analysed.id);
  let job = await saveMapping(r, await getJob(r, analysed.id), { mappings: MAPPINGS, valueMappings: [] });
  for (let run = 0; run < 2; run++) {
    const requested = await requestDryRun(r, await getJob(r, job.id), { dietary: { lawfulBasis: 'consent' } });
    expect(await runDryRun(deps(), r, requested.id)).toBe('validated');
    job = await getJob(r, requested.id);
  }
  return job;
}

/** As validated, then committed; Anna's new profile. */
async function committed(r: Restaurant) {
  const job = await validated(r);
  await requestCommit(r, job);
  expect(await commits.runCommit(r.scope, job.id)).toBe('committed');
  const anna = (
    await owner.query<{ id: string }>(`SELECT id FROM guest WHERE organisation_id = $1 AND email = $2`, [
      r.scope.organisationId,
      'anna.erase@example.test',
    ])
  ).rows[0]!.id;
  return { job: await getJob(r, job.id), anna };
}

/** The first trace of Anna with its surroundings, or null. */
const leak = (text: string, pattern: RegExp = ANNA) => {
  const m = pattern.exec(text);
  return m ? text.slice(Math.max(0, m.index - 80), m.index + 40) : null;
};

const records = async (jobId: string) =>
  (
    await owner.query<{ text: string; row_number: number; run: number; result: string | null; guest_action: string }>(
      `SELECT to_jsonb(x)::text AS text, row_number, run, result, guest_action
         FROM import_record x WHERE import_job_id = $1 ORDER BY run, row_number`,
      [jobId],
    )
  ).rows;

const figures = async (jobId: string) =>
  (await owner.query(`SELECT counts_json, status FROM import_job WHERE id = $1`, [jobId])).rows[0];

describe('anonymisation redacts the import rows of the guest', () => {
  it('staff anonymise: no allergy, diet, name or contact in any run; the other guest and the figures stay', async () => {
    const r = await restaurant(app, 'final-2-staff');
    const { job, anna } = await committed(r);
    const before = await records(job.id);
    expect(before).toHaveLength(4);
    expect(before.map((x) => x.text).join('\n')).toMatch(ANNA);
    const jobBefore = await figures(job.id);
    const reportBefore = await r.admin.send('get', r.path(`/imports/${job.id}/report`));
    expect(reportBefore.status, JSON.stringify(reportBefore.body)).toBe(200);
    const org = r.scope.organisationId;
    const guest = Guest.parse((await r.admin.send('get', `/orgs/${org}/guests/${anna}`)).body);
    const res = await r.admin.send(
      'post',
      `/orgs/${org}/guests/${anna}/anonymise`,
      { version: guest.version, reason: 'Verzoek van de gast' },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
    const after = await records(job.id);
    expect(leak(after.map((x) => x.text).join('\n'))).toBeNull();
    // Bram's rows are untouched; the results, actions and the job's figures are as they were.
    expect(
      after
        .filter((x) => x.row_number === 2)
        .map((x) => x.text)
        .join('\n'),
    ).toContain('bram.stays@example.test');
    expect(
      after.map(({ result, guest_action, run, row_number }) => ({ result, guest_action, run, row_number })),
    ).toEqual(before.map(({ result, guest_action, run, row_number }) => ({ result, guest_action, run, row_number })));
    expect(await figures(job.id)).toEqual(jobBefore);
    const report = await r.admin.send('get', r.path(`/imports/${job.id}/report`));
    expect(report.status, JSON.stringify(report.body)).toBe(200);
    expect(report.body).toEqual(reportBefore.body);
    // The analysis's sample values of the job go as well (the column names stay).
    const detail = await r.admin.send('get', r.path(`/imports/${job.id}`));
    expect(detail.status).toBe(200);
    expect(leak(JSON.stringify(detail.body))).toBeNull();
    expect(JSON.stringify(detail.body)).toContain('Allergie notitie');
    // The import can still be rolled back.
    expect((await sendRollback(r, await getJob(r, job.id), 'Wrong file')).status).toBe(202);
    expect(await commits.runRollback(r.scope, job.id)).toBe('rolled_back');
    expect(leak((await records(job.id)).map((x) => x.text).join('\n'))).toBeNull();
    // DB-heavy integration test; under CI load up to ~16 s
  }, 30_000);

  it('the retention job anonymises: the same', async () => {
    const r = await restaurant(app, 'final-2-retention');
    const { job } = await committed(r);
    const jobBefore = await figures(job.id);
    await anonymiseOrganisation(
      worker,
      r.scope.organisationId,
      new Date('2040-01-01T00:00:00Z'),
      'created',
      new Date('2040-01-01T00:00:00Z'),
    );
    const after = await records(job.id);
    expect(after).toHaveLength(4);
    expect(leak(after.map((x) => x.text).join('\n'))).toBeNull();
    expect(after.map((x) => x.text).join('\n')).not.toContain('bram.stays@example.test');
    expect(await figures(job.id)).toEqual(jobBefore);
    // DB-heavy integration test; under CI load up to ~16 s
  }, 30_000);
  it('the merge family: the imported profile merged into another, that one anonymised by staff', async () => {
    const r = await restaurant(app, 'final-2-family');
    const { job, anna } = await committed(r);
    const org = r.scope.organisationId;
    const survivor = (
      await owner.query<{ id: string }>(
        `INSERT INTO guest (organisation_id, name, email) VALUES ($1, 'Fam Test', 'fam.survivor@example.test') RETURNING id`,
        [org],
      )
    ).rows[0]!.id;
    await owner.query('UPDATE guest SET merged_into_id = $1 WHERE id = $2', [survivor, anna]);
    const guest = Guest.parse((await r.admin.send('get', `/orgs/${org}/guests/${survivor}`)).body);
    const res = await r.admin.send(
      'post',
      `/orgs/${org}/guests/${survivor}/anonymise`,
      { version: guest.version, reason: 'Verzoek van de gast' },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
    const after = await records(job.id);
    expect(leak(after.map((x) => x.text).join('\n'))).toBeNull();
    expect(after.map((x) => x.text).join('\n')).toContain('bram.stays@example.test');
    // DB-heavy integration test; under CI load up to ~16 s
  }, 30_000);

  it('a job not yet committed that matched the guest: readable afterwards, its commit is refused', async () => {
    const r = await restaurant(app, 'final-2-pending');
    const org = r.scope.organisationId;
    const existing = (
      await owner.query<{ id: string }>(
        `INSERT INTO guest (organisation_id, name, email) VALUES ($1, 'Anna P.', 'anna.erase@example.test') RETURNING id`,
        [org],
      )
    ).rows[0]!.id;
    const job = await validated(r);
    const before = await records(job.id);
    expect(before.filter((x) => x.row_number === 1).every((x) => x.guest_action !== 'new')).toBe(true);
    const jobBefore = await figures(job.id);
    const guest = Guest.parse((await r.admin.send('get', `/orgs/${org}/guests/${existing}`)).body);
    const res = await r.admin.send(
      'post',
      `/orgs/${org}/guests/${existing}/anonymise`,
      { version: guest.version, reason: 'Verzoek van de gast' },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
    expect(leak((await records(job.id)).map((x) => x.text).join('\n'))).toBeNull();
    expect(await figures(job.id)).toEqual(jobBefore);
    for (const path of [`/imports/${job.id}`, `/imports/${job.id}/exceptions`]) {
      const read = await r.admin.send('get', r.path(path));
      expect(read.status, `${path} ${JSON.stringify(read.body)}`).toBe(200);
      expect(JSON.stringify(read.body)).not.toMatch(ANNA);
    }
    // Codex delta on cf2ee44a, point 1: the job is erased, so its commit is refused (a commit already running
    // refuses the row instead: guest_anonymised).
    const commit = await sendCommit(r, await getJob(r, job.id));
    expect(commit.status, JSON.stringify(commit.body)).toBe(409);
    expect(commit.body).toMatchObject({ error: { code: 'IMPORT_SOURCE_ERASED' } });
    // DB-heavy integration test; under CI load up to ~16 s
  }, 30_000);
  it('a group with the guest as a candidate: its rows are erased, the exceptions still read', async () => {
    const r = await restaurant(app, 'final-2-candidate');
    const org = r.scope.organisationId;
    const insert = async (name: string, email: string, phone: string | null) =>
      (
        await owner.query<{ id: string }>(
          `INSERT INTO guest (organisation_id, name, email, phone) VALUES ($1, $2, $3, $4) RETURNING id`,
          [org, name, email, phone],
        )
      ).rows[0]!.id;
    // Anna's email points at one profile, her phone at another: an identity conflict, held for a person.
    const byEmail = await insert('Anna P.', 'anna.erase@example.test', null);
    await insert('Bob Other', 'bob.other@example.test', '+31612345001');
    const job = await validated(r);
    const NAME = /anna|pinda|peanuts|gluten|ernstig|veganistisch|1990-03-14/i;
    const before = await exceptionsOf(r, job.id);
    expect(JSON.stringify(before)).toMatch(NAME);
    const guest = Guest.parse((await r.admin.send('get', `/orgs/${org}/guests/${byEmail}`)).body);
    const res = await r.admin.send(
      'post',
      `/orgs/${org}/guests/${byEmail}/anonymise`,
      { version: guest.version, reason: 'Verzoek van de gast' },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
    expect(leak((await records(job.id)).map((x) => x.text).join('\n'))).toBeNull();
    const read = await r.admin.send('get', r.path(`/imports/${job.id}/exceptions`));
    expect(read.status, JSON.stringify(read.body)).toBe(200);
    expect((read.body as { items: unknown[] }).items.length).toBeGreaterThan(0);
    expect(leak(JSON.stringify(read.body), NAME)).toBeNull();
    // Codex delta on cf2ee44a, point 3: a decision on the erased group is refused, never a 500.
    const group = (read.body as { items: { group: string | null }[] }).items[0]!.group!;
    const resolved = await sendResolve(r, await getJob(r, job.id), [{ kind: 'identity', group, resolution: 'new' }]);
    expect(resolved.status, JSON.stringify(resolved.body)).toBe(409);
    expect(resolved.body).toMatchObject({ error: { code: 'IMPORT_SOURCE_ERASED' } });
    // DB-heavy integration test; under CI load up to ~16 s
  }, 30_000);

  // Codex delta on cf2ee44a, points 1 and 2: the job's source is never read again, and its preview keeps no values.
  it('an erased job is never run again and its preview keeps no tag names; a new upload works', async () => {
    const r = await restaurant(app, 'final-3-erased');
    const org = r.scope.organisationId;
    const existing = (
      await owner.query<{ id: string }>(
        `INSERT INTO guest (organisation_id, name, email) VALUES ($1, 'Anna P.', 'anna.erase@example.test') RETURNING id`,
        [org],
      )
    ).rows[0]!.id;
    const file = [
      'Naam;E-mail;Tags',
      'Anna Pinda;anna.erase@example.test;Annatag pindaroom',
      'Bram Blijft;bram.stays@example.test;',
    ].join('\n');
    const analysed = await requestAnalysis(r, await uploaded(r, 'tags.csv', Buffer.from(file, 'utf8')));
    await runAnalysis({ ...deps(), ai: null }, r, analysed.id);
    const mapped = await saveMapping(r, await getJob(r, analysed.id), {
      mappings: [
        { sourceColumn: 'Naam', targetField: 'guest.name' },
        { sourceColumn: 'E-mail', targetField: 'guest.email' },
        { sourceColumn: 'Tags', targetField: 'guest.tags' },
      ],
      valueMappings: [],
    });
    const requested = await requestDryRun(r, mapped);
    expect(await runDryRun(deps(), r, requested.id)).toBe('validated');
    const before = await r.admin.send('get', r.path(`/imports/${requested.id}`));
    expect(JSON.stringify(before.body)).toContain('Annatag pindaroom');
    const guest = Guest.parse((await r.admin.send('get', `/orgs/${org}/guests/${existing}`)).body);
    const res = await r.admin.send(
      'post',
      `/orgs/${org}/guests/${existing}/anonymise`,
      { version: guest.version, reason: 'Verzoek van de gast' },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
    const after = await r.admin.send('get', r.path(`/imports/${requested.id}`));
    expect(after.status, JSON.stringify(after.body)).toBe(200);
    expect(leak(JSON.stringify(after.body))).toBeNull();
    const job = await getJob(r, requested.id);
    const refused = [
      await sendDryRun(r, job),
      await r.admin.send(
        'post',
        r.path(`/imports/${job.id}/analyze`),
        { version: job.version },
        { headers: idempotency() },
      ),
      await sendCommit(r, job),
      await sendResolve(r, job, [{ kind: 'identity', group: 'g1', resolution: 'new' }]),
    ];
    for (const answer of refused) {
      expect(answer.status, JSON.stringify(answer.body)).toBe(409);
      expect(answer.body).toMatchObject({ error: { code: 'IMPORT_SOURCE_ERASED' } });
    }
    // The same file uploaded again is a new import.
    await requestAnalysis(r, await uploaded(r, 'tags.csv', Buffer.from(file, 'utf8')));
    // DB-heavy integration test; under CI load up to ~16 s
  }, 30_000);
});
