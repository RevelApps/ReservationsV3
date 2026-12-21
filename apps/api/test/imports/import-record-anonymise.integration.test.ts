import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { anonymiseOrganisation, createDatabase, type Database, memoryObjectStore } from '@guestit/backend';
import { Guest, ImportJob } from '@guestit/contracts';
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

// DR-194 (k), the central rule of erasure (Codex delta on 7fce66e0): the marker covers the whole batch, every path
// checks it under the job's lock before it writes, and the value mappings keep no source values.
describe('the central rule of erasure', () => {
  const upload = async (r: Restaurant, text: string, filename: string, query = ''): Promise<ImportJob> => {
    const res = await r.admin.send(
      'post',
      r.path(`/imports?filename=${encodeURIComponent(filename)}${query}`),
      Buffer.from(text, 'utf8'),
      { headers: { ...idempotency(), 'Content-Type': 'application/octet-stream' } },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return ImportJob.parse(res.body);
  };
  const analysedJob = async (r: Restaurant, job: ImportJob) => {
    await requestAnalysis(r, job);
    expect(await runAnalysis({ ...deps(), ai: null }, r, job.id)).toBe('analyzed');
  };
  const code = (res: { body: unknown }) => (res.body as { error?: { code?: string } }).error?.code;

  it('a sibling file of the batch: its dry run and mapping save give 409; its value mappings lose the source values', async () => {
    const r = await restaurant(app, 'final-4-batch');
    const org = r.scope.organisationId;
    const anna = (
      await owner.query<{ id: string }>(
        `INSERT INTO guest (organisation_id, name, email) VALUES ($1, 'Anna P.', 'anna.erase@example.test') RETURNING id`,
        [org],
      )
    ).rows[0]!.id;
    const guests = await upload(
      r,
      'Klantnummer;Naam;E-mail\nK-1;Anna Pinda;anna.erase@example.test\n',
      'guests.csv',
      '&group=true',
    );
    const bookings = await upload(
      r,
      'Klant;Datum;Tijd;Personen;Status\nK-1;14-10-2026;19:00;2;VIP Anna Pinda\n',
      'bookings.csv',
      `&batchId=${guests.batch!.id}`,
    );
    for (const job of [guests, bookings]) await analysedJob(r, job);
    const mappedGuests = await saveMapping(r, await getJob(r, guests.id), {
      mappings: [
        { sourceColumn: 'Klantnummer', targetField: 'guest.externalId' },
        { sourceColumn: 'Naam', targetField: 'guest.name' },
        { sourceColumn: 'E-mail', targetField: 'guest.email' },
      ],
    });
    await requestDryRun(r, mappedGuests);
    expect(await runDryRun(deps(), r, guests.id)).toBe('validated');
    const BOOKINGS = {
      mappings: [
        { sourceColumn: 'Klant', targetField: 'reservation.guestRef' },
        { sourceColumn: 'Datum', targetField: 'reservation.date' },
        { sourceColumn: 'Tijd', targetField: 'reservation.time' },
        { sourceColumn: 'Personen', targetField: 'reservation.partySize' },
        { sourceColumn: 'Status', targetField: 'reservation.status' },
      ],
      valueMappings: [{ sourceColumn: 'Status', sourceValue: 'VIP Anna Pinda', targetValue: 'confirmed' }],
    };
    await saveMapping(r, await getJob(r, bookings.id), BOOKINGS);
    const guest = Guest.parse((await r.admin.send('get', `/orgs/${org}/guests/${anna}`)).body);
    const res = await r.admin.send(
      'post',
      `/orgs/${org}/guests/${anna}/anonymise`,
      { version: guest.version, reason: 'Verzoek van de gast' },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
    const sibling = await getJob(r, bookings.id);
    const dry = await sendDryRun(r, sibling);
    expect(dry.status, JSON.stringify(dry.body)).toBe(409);
    expect(code(dry)).toBe('IMPORT_SOURCE_ERASED');
    // The mapping save is refused before the source is loaded.
    const map = await r.admin.send(
      'post',
      r.path(`/imports/${bookings.id}/map`),
      { version: sibling.version, ...BOOKINGS },
      { headers: idempotency() },
    );
    expect(map.status, JSON.stringify(map.body)).toBe(409);
    expect(code(map)).toBe('IMPORT_SOURCE_ERASED');
    const stored = await owner.query<{ text: string }>(
      `SELECT value_mappings_json::text AS text FROM import_mapping WHERE import_job_id = ANY ($1::uuid[])`,
      [[guests.id, bookings.id]],
    );
    expect(stored.rows.map((row) => row.text).join('\n')).not.toMatch(/anna|pinda/i);
    expect(stored.rows.map((row) => row.text).join('\n')).toContain('confirmed');
    const detail = await r.admin.send('get', r.path(`/imports/${bookings.id}`));
    expect(detail.status, JSON.stringify(detail.body)).toBe(200);
    expect(JSON.stringify(detail.body)).not.toMatch(/anna|pinda/i);
    // DB-heavy integration test; under CI load up to ~16 s
  }, 30_000);

  // Codex delta on e5b4df9b, point 1: the definer function keeps to the location context, as the policy does.
  it('the value-mapping redaction touches no mapping of another location', async () => {
    const r = await restaurant(app, 'final-5-location');
    const job = await upload(r, 'Klant;Status\nK-1;VIP Anna Pinda\n', 'bookings.csv');
    await analysedJob(r, job);
    await saveMapping(r, await getJob(r, job.id), {
      mappings: [
        { sourceColumn: 'Klant', targetField: 'reservation.guestRef' },
        { sourceColumn: 'Status', targetField: 'reservation.status' },
      ],
      valueMappings: [{ sourceColumn: 'Status', sourceValue: 'VIP Anna Pinda', targetValue: 'confirmed' }],
    });
    await owner.query('UPDATE import_job SET erased_at = now() WHERE id = $1', [job.id]);
    const redact = async (locationId: string | null) => {
      await owner.query('BEGIN');
      try {
        await owner.query(`SELECT set_config('app.organisation_id', $1, true)`, [r.scope.organisationId]);
        await owner.query(`SELECT set_config('app.location_id', $1, true)`, [locationId ?? '']);
        const { rows } = await owner.query<{ n: number }>('SELECT app_redact_import_value_mappings($1::uuid[]) AS n', [
          [job.id],
        ]);
        return rows[0]!.n;
      } finally {
        await owner.query('COMMIT');
      }
    };
    const mappings = async () =>
      (
        await owner.query<{ text: string }>(
          `SELECT string_agg(value_mappings_json::text, ' ') AS text FROM import_mapping WHERE import_job_id = $1`,
          [job.id],
        )
      ).rows[0]!.text;
    expect(await redact(randomUUID())).toBe(0);
    expect(await mappings()).toContain('VIP Anna Pinda');
    expect(await redact(r.scope.locationId)).toBeGreaterThan(0);
    expect(await mappings()).not.toContain('VIP Anna Pinda');
  });

  // Codex delta on e5b4df9b, point 3: no file joins a batch that anonymisation erased.
  it('an upload into an erased batch gives 409', async () => {
    const r = await restaurant(app, 'final-5-batch-upload');
    const guests = await upload(r, 'Naam;E-mail\nAnna Pinda;anna.erase@example.test\n', 'guests.csv', '&group=true');
    await owner.query('UPDATE import_job SET erased_at = now() WHERE id = $1', [guests.id]);
    const res = await r.admin.send(
      'post',
      r.path(`/imports?filename=bookings.csv&batchId=${guests.batch!.id}`),
      Buffer.from('Klant;Datum\nK-1;14-10-2026\n', 'utf8'),
      { headers: { ...idempotency(), 'Content-Type': 'application/octet-stream' } },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(code(res)).toBe('IMPORT_SOURCE_ERASED');
  });

  it('an erasure while a dry run works: the dry run writes nothing when it persists', async () => {
    const r = await restaurant(app, 'final-4-race');
    const analysed = await requestAnalysis(r, await uploaded(r, 'file.csv', Buffer.from(FILE, 'utf8')));
    await runAnalysis({ ...deps(), ai: null }, r, analysed.id);
    const mapped = await saveMapping(r, await getJob(r, analysed.id), { mappings: MAPPINGS, valueMappings: [] });
    const requested = await requestDryRun(r, mapped, { dietary: { lawfulBasis: 'consent' } });
    // A second connection holds the job's row lock: the worker passes its first check, does the work and waits
    // at its persist; meanwhile the job is erased (as eraseGuestTraces marks it, under the same lock).
    const holder = new Client({ connectionString: tdb.migrationUrl });
    const watcher = new Client({ connectionString: tdb.migrationUrl });
    await holder.connect();
    await watcher.connect();
    try {
      await holder.query('BEGIN');
      await holder.query('SELECT id FROM import_job WHERE id = $1 FOR UPDATE', [requested.id]);
      const running = runDryRun(deps(), r, requested.id);
      for (let i = 0; i < 200; i++) {
        const waiting = await watcher.query(
          `SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query ILIKE '%import_job%'`,
        );
        if (waiting.rowCount) break;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      await holder.query('UPDATE import_job SET erased_at = now() WHERE id = $1', [requested.id]);
      await holder.query('COMMIT');
      expect(await running).not.toBe('validated');
    } finally {
      await holder.end();
      await watcher.end();
    }
    const written = await owner.query('SELECT 1 FROM import_record WHERE import_job_id = $1', [requested.id]);
    expect(written.rowCount).toBe(0);
    expect((await getJob(r, requested.id)).status).not.toBe('validated');
    // DB-heavy integration test; under CI load up to ~16 s
  }, 30_000);

  // Codex delta on e5b4df9b, point 2: the first dry run, while no record exists yet for anonymisation to find.
  it('a guest anonymised between the match and the persist: the record holds no name and no allergy', async () => {
    const r = await restaurant(app, 'final-5-guest-race');
    const anna = (
      await owner.query<{ id: string }>(
        `INSERT INTO guest (organisation_id, name, email) VALUES ($1, 'Anna P.', 'anna.erase@example.test') RETURNING id`,
        [r.scope.organisationId],
      )
    ).rows[0]!.id;
    // The file is part of a batch: its sibling has a value mapping with a source value.
    const analysed = await upload(r, FILE, 'file.csv', '&group=true');
    const sibling = await upload(
      r,
      'Klant;Status\nK-1;VIP Anna Pinda\n',
      'bookings.csv',
      `&batchId=${analysed.batch!.id}`,
    );
    for (const job of [analysed, sibling]) await analysedJob(r, job);
    await saveMapping(r, await getJob(r, sibling.id), {
      mappings: [
        { sourceColumn: 'Klant', targetField: 'reservation.guestRef' },
        { sourceColumn: 'Status', targetField: 'reservation.status' },
      ],
      valueMappings: [{ sourceColumn: 'Status', sourceValue: 'VIP Anna Pinda', targetValue: 'confirmed' }],
    });
    const mapped = await saveMapping(r, await getJob(r, analysed.id), { mappings: MAPPINGS, valueMappings: [] });
    const requested = await requestDryRun(r, mapped, { dietary: { lawfulBasis: 'consent' } });
    // A second connection holds the guest row as anonymisation does; the dry run matches Anna, then waits at its
    // persist; meanwhile she is anonymised.
    const holder = new Client({ connectionString: tdb.migrationUrl });
    const watcher = new Client({ connectionString: tdb.migrationUrl });
    await holder.connect();
    await watcher.connect();
    try {
      await holder.query('BEGIN');
      await holder.query('SELECT id FROM guest WHERE id = $1 FOR UPDATE', [anna]);
      const running = runDryRun(deps(), r, requested.id);
      for (let i = 0; i < 200; i++) {
        const waiting = await watcher.query(
          `SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query ILIKE '%guest%'`,
        );
        if (waiting.rowCount) break;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      await holder.query(`UPDATE guest SET anonymised_at = now(), name = NULL, email = NULL WHERE id = $1`, [anna]);
      await holder.query('COMMIT');
      await running;
    } finally {
      await holder.end();
      await watcher.end();
    }
    const stored = (await records(requested.id)).map((x) => x.text).join('\n');
    expect(leak(stored)).toBeNull();
    // Bram's row is untouched.
    expect(stored).toContain('bram.stays@example.test');
    // Codex delta on ba10e467: the same erase as anonymisation: the whole batch is marked, the value mappings and
    // the column samples keep no source values.
    const marked = await owner.query<{ id: string }>(
      'SELECT id FROM import_job WHERE id = ANY ($1::uuid[]) AND erased_at IS NOT NULL ORDER BY id',
      [[requested.id, sibling.id]],
    );
    expect(marked.rows.map((row) => row.id)).toEqual([requested.id, sibling.id].sort());
    const traces = await owner.query<{ text: string }>(
      `SELECT value_mappings_json::text AS text FROM import_mapping WHERE import_job_id = ANY ($1::uuid[])
       UNION ALL SELECT schema_json::text FROM import_source WHERE import_job_id = ANY ($1::uuid[])`,
      [[requested.id, sibling.id]],
    );
    expect(leak(traces.rows.map((row) => row.text).join('\n'))).toBeNull();
    expect(traces.rows.map((row) => row.text).join('\n')).not.toContain('VIP Anna Pinda');
    // DB-heavy integration test; under CI load up to ~16 s
  }, 30_000);
});
