import type { INestApplication } from '@nestjs/common';
import { ImportJob } from '@guestit/contracts';
import { createDatabase, type Database, memoryObjectStore } from '@guestit/backend';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ImportCommitService } from '../../src/modules/import/import-commit.service';
import { restaurant } from '../capacity/capacity-setup';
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
  sendResolve,
  uploaded,
} from './imports-setup';

// DR-189 — values that do not reach the guest (invented data), against a real
// database: the dry run marks what the fill-only-where-empty rule leaves out
// (notice not_filled, per field), and the commit does exactly that: every
// marked value is absent from the guest, every other one is there. Dates are
// ISO or day first; one that could only be month first is left out
// (ignored_value), never read as another day. A group waiting for a decision
// is marked once it is decided; a value equal to the stored one is no loss
// (no notice).

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
let commits: ImportCommitService;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const store = memoryObjectStore();
const deps = () => ({ db: worker, store, now: () => clock.now() });

const FILE = [
  'Name;Email;Phone;Last name;Country;Notes;Updated at;Birthdate',
  // Anna exists: her country, notes, last name and last activity stay; the birthday fills.
  'Anna de Vries;anna@example.test;;Vries;DE;Nieuw;2020-01-01 10:00;31-12-1980',
  // Bram is new: his first row creates him; its birthday can only be month first.
  'Bram Bakker;bram@example.test;;Bakker;BE;Eerste;31/12/2021 10:00;12/31/1985',
  // A later row of Bram: phone and birthday fill what is empty; the rest is left out.
  'Bram Bakker;bram@example.test;+32471234567;Bakker;NL;Tweede;2022-01-01;1985-12-31',
].join('\n');

const MAPPINGS = [
  ['Name', 'guest.name'],
  ['Email', 'guest.email'],
  ['Phone', 'guest.phone'],
  ['Last name', 'guest.lastName'],
  ['Country', 'guest.country'],
  ['Notes', 'guest.notes'],
  ['Updated at', 'guest.lastActivityAt'],
  ['Birthdate', 'guest.birthday'],
].map(([sourceColumn, targetField]) => ({ sourceColumn: sourceColumn!, targetField: targetField! }));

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

describe('values that do not reach the guest are counted before the commit (DR-189)', () => {
  it('the notices name exactly what the commit leaves out', async () => {
    const r = await restaurant(app, 'guest-fields-3');
    await owner.query(
      `INSERT INTO guest (organisation_id, name, email, last_name, country, notes, last_activity_at)
       VALUES ($1, 'Anna de Vries', 'anna@example.test', 'de Vries', 'NL', 'Bestaand', '2025-01-01T00:00:00Z')`,
      [r.scope.organisationId],
    );
    const analysed = await requestAnalysis(r, await uploaded(r, 'guests.csv', Buffer.from(FILE, 'utf8')));
    await runAnalysis({ ...deps(), ai: null }, r, analysed.id);
    const mapped = await saveMapping(r, await getJob(r, analysed.id), { mappings: MAPPINGS, valueMappings: [] });
    const requested = await requestDryRun(r, mapped);
    expect(await runDryRun(deps(), r, requested.id)).toBe('validated');
    const job = await getJob(r, requested.id);

    expect(job.preview?.invalid).toBe(0);
    expect(job.preview?.guests).toMatchObject({ new: 1, updated: 1 });
    expect(
      [...(job.preview?.notices ?? [])].sort((a, b) => `${a.code}${a.field}`.localeCompare(`${b.code}${b.field}`)),
    ).toEqual([
      { field: 'guest.birthday', code: 'ignored_value', count: 1 },
      { field: 'guest.country', code: 'not_filled', count: 2 },
      { field: 'guest.lastActivityAt', code: 'not_filled', count: 2 },
      { field: 'guest.lastName', code: 'not_filled', count: 1 },
      { field: 'guest.notes', code: 'not_filled', count: 2 },
    ]);

    await requestCommit(r, job);
    expect(await commits.runCommit(r.scope, job.id)).toBe('committed');
    const { rows } = await owner.query(
      `SELECT name, phone, last_name, country, notes, birth_month, birth_day,
              to_char(last_activity_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS last_activity
       FROM guest WHERE organisation_id = $1 ORDER BY name`,
      [r.scope.organisationId],
    );
    expect(rows).toEqual([
      {
        name: 'Anna de Vries',
        phone: null,
        last_name: 'de Vries',
        country: 'NL',
        notes: 'Bestaand',
        birth_month: 12,
        birth_day: 31,
        last_activity: '2025-01-01',
      },
      {
        name: 'Bram Bakker',
        phone: '+32471234567',
        last_name: 'Bakker',
        country: 'BE',
        notes: 'Eerste',
        birth_month: 12,
        birth_day: 31,
        last_activity: '2021-12-31',
      },
    ]);
  });

  it('a decision marks what then does not reach the chosen profile; equal values', async () => {
    const r = await restaurant(app, 'guest-fields-3-decision');
    // The row's email points at Dirk, its phone at Eva: a conflict, decided by linking Dirk.
    const { rows: seeded } = await owner.query<{ id: string }>(
      `INSERT INTO guest (organisation_id, name, email, phone, country, notes, last_activity_at)
       VALUES ($1, 'Dirk Visser', 'dirk@example.test', NULL, 'NL', 'Bestaand', '2025-01-01T00:00:00Z'),
              ($1, 'Eva Visser', NULL, '+31634567890', NULL, NULL, '2025-01-01T00:00:00Z')
       RETURNING id`,
      [r.scope.organisationId],
    );
    const dirk = seeded[0]!.id;
    const file = [
      'Name;Email;Phone;Country;Notes;Updated at',
      // The last activity equals Dirk's own: no notice for it.
      'Dirk Visser;dirk@example.test;+31634567890;BE;Nieuw;2025-01-01T00:00:00Z',
    ].join('\n');
    const analysed = await requestAnalysis(r, await uploaded(r, 'decide.csv', Buffer.from(file, 'utf8')));
    await runAnalysis({ ...deps(), ai: null }, r, analysed.id);
    const mapped = await saveMapping(r, await getJob(r, analysed.id), {
      mappings: [
        ['Name', 'guest.name'],
        ['Email', 'guest.email'],
        ['Phone', 'guest.phone'],
        ['Country', 'guest.country'],
        ['Notes', 'guest.notes'],
        ['Updated at', 'guest.lastActivityAt'],
      ].map(([sourceColumn, targetField]) => ({ sourceColumn: sourceColumn!, targetField: targetField! })),
      valueMappings: [],
    });
    const requested = await requestDryRun(r, mapped);
    expect(await runDryRun(deps(), r, requested.id)).toBe('validated');
    let job = await getJob(r, requested.id);
    // Waiting for the decision: which profile the row fills is not known yet.
    expect(job.preview?.pending).toBe(1);
    expect(job.preview?.notices).toEqual([]);

    const exceptions = await exceptionsOf(r, job.id);
    const res = await sendResolve(r, job, [
      { kind: 'identity', group: exceptions.items[0]!.group!, resolution: 'link', guestId: dirk },
    ]);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    job = ImportJob.parse(res.body);
    expect(job.preview?.pending).toBe(0);
    expect([...(job.preview?.notices ?? [])].sort((a, b) => a.field.localeCompare(b.field))).toEqual([
      { field: 'guest.country', code: 'not_filled', count: 1 },
      { field: 'guest.notes', code: 'not_filled', count: 1 },
    ]);
    const stored = await owner.query<{ issues: string[] }>(
      `SELECT issues FROM import_record WHERE import_job_id = $1`,
      [job.id],
    );
    expect([...stored.rows[0]!.issues].sort()).toEqual(['not_filled', 'not_filled']);

    await requestCommit(r, job);
    expect(await commits.runCommit(r.scope, job.id)).toBe('committed');
    const { rows } = await owner.query(
      `SELECT phone, country, notes, to_char(last_activity_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS last_activity
       FROM guest WHERE id = $1`,
      [dirk],
    );
    // Marked values are absent, the unmarked phone filled the empty field.
    expect(rows).toEqual([{ phone: '+31634567890', country: 'NL', notes: 'Bestaand', last_activity: '2025-01-01' }]);
  });
});

describe("Zenchef's computed frequency tags (DR-189)", () => {
  it('are left out and counted in the dry run, whoever mapped the column; other tags are imported', async () => {
    const r = await restaurant(app, 'guest-fields-3-tags');
    // The location already defines the guest tag VIP 1 (Settings): it is not listed as new.
    await owner.query(
      `INSERT INTO tag_definition (organisation_id, location_id, kind, name, colour)
       VALUES ($1, $2, 'guest', 'vip 1', '#6F6F69')`,
      [r.scope.organisationId, r.scope.locationId],
    );
    const file = [
      'Name;Email;Labels',
      'Ada Aal;ada@example.test;Vaste gast, VIP 1',
      'Bob Bos;bob@example.test;  zeer   REGELMATIG |No-show',
      'Cas Cop;cas@example.test;VIP 1',
      // Whole values only: these contain a label but are not one.
      'Dirk Dam;dirk@example.test;Nieuwjaar|Vaste gast VIP',
    ].join('\n');
    const analysed = await requestAnalysis(r, await uploaded(r, 'tags.csv', Buffer.from(file, 'utf8')));
    await runAnalysis({ ...deps(), ai: null }, r, analysed.id);
    // Mapped by a person (not a synonym): the labels are still left out.
    const mapped = await saveMapping(r, await getJob(r, analysed.id), {
      mappings: [
        { sourceColumn: 'Name', targetField: 'guest.name' },
        { sourceColumn: 'Email', targetField: 'guest.email' },
        { sourceColumn: 'Labels', targetField: 'guest.tags' },
      ],
      valueMappings: [],
    });
    const requested = await requestDryRun(r, mapped);
    expect(await runDryRun(deps(), r, requested.id)).toBe('validated');
    const job = await getJob(r, requested.id);
    expect(job.preview?.invalid).toBe(0);
    expect(job.preview?.notices).toEqual([{ field: 'guest.tags', code: 'computed_value', count: 2 }]);
    // The tag names the import brings that the location has not defined, to spot a stray label.
    expect(job.preview?.newGuestTags).toEqual(['Nieuwjaar', 'No-show', 'Vaste gast VIP']);

    await requestCommit(r, job);
    expect(await commits.runCommit(r.scope, job.id)).toBe('committed');
    const { rows } = await owner.query(`SELECT name, tags FROM guest WHERE organisation_id = $1 ORDER BY name`, [
      r.scope.organisationId,
    ]);
    expect(rows).toEqual([
      { name: 'Ada Aal', tags: ['VIP 1'] },
      { name: 'Bob Bos', tags: ['No-show'] },
      { name: 'Cas Cop', tags: ['VIP 1'] },
      { name: 'Dirk Dam', tags: ['Nieuwjaar', 'Vaste gast VIP'] },
    ]);
  });
});
