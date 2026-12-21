import type { INestApplication } from '@nestjs/common';
import { createDatabase, type Database, memoryObjectStore } from '@guestit/backend';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { FakeClock, startTestApp } from '../support/test-app';
import { idempotency } from '../support/authz';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { ImportCommitService } from '../../src/modules/import/import-commit.service';
import {
  getJob,
  requestAnalysis,
  requestCommit,
  requestDryRun,
  runAnalysis,
  sendCommit,
  sendDryRun,
  runDryRun,
  saveMapping,
  uploaded,
} from './imports-setup';

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
let commits: ImportCommitService;
const clock = new FakeClock(new Date('2026-12-20T10:00:00.000Z'));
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

/** Uploads an invented file, maps it as given (AI off) and runs the dry run. */
async function dryRun(r: Restaurant, file: string, mappings: [string, string][] | null, body: object = {}) {
  const analysed = await requestAnalysis(r, await uploaded(r, 'file.csv', Buffer.from(file, 'utf8')));
  await runAnalysis({ ...deps(), ai: null }, r, analysed.id);
  const proposed = await getJob(r, analysed.id);
  const mapped = await saveMapping(r, proposed, {
    mappings: mappings
      ? mappings.map(([sourceColumn, targetField]) => ({ sourceColumn, targetField }))
      : (proposed.mapping?.entries ?? []).map((e) => ({ sourceColumn: e.sourceColumn, targetField: e.targetField })),
    valueMappings: mappings ? [] : (proposed.mapping?.valueMappings ?? []),
  });
  const requested = await requestDryRun(r, mapped, body);
  expect(await runDryRun(deps(), r, requested.id)).toBe('validated');
  return { proposed, job: await getJob(r, requested.id) };
}

/** As dryRun, with the proposal kept except the columns given (a person's own choice). */
async function dryRunOverriding(r: Restaurant, file: string, override: Record<string, string | null>) {
  const analysed = await requestAnalysis(r, await uploaded(r, 'file.csv', Buffer.from(file, 'utf8')));
  await runAnalysis({ ...deps(), ai: null }, r, analysed.id);
  const proposed = await getJob(r, analysed.id);
  const mapped = await saveMapping(r, proposed, {
    mappings: (proposed.mapping?.entries ?? []).map((e) => ({
      sourceColumn: e.sourceColumn,
      targetField: e.sourceColumn in override ? override[e.sourceColumn]! : e.targetField,
    })),
    valueMappings: proposed.mapping?.valueMappings ?? [],
  });
  const requested = await requestDryRun(r, mapped, {});
  expect(await runDryRun(deps(), r, requested.id)).toBe('validated');
  return { proposed, job: await getJob(r, requested.id) };
}

const codeOf = (res: { body: unknown }) => (res.body as { error?: { code?: string } }).error?.code;

const locationName = async (r: Restaurant) =>
  (await owner.query<{ name: string }>('SELECT name FROM location WHERE id = $1', [r.scope.locationId])).rows[0]!.name;

// Codex review of e960dd01, point 4 (DR-194): only the "Bookings number"
// column of the import's own location (by its exact name) is the imported
// booking count. A column of another location is not imported: never the
// count, never a line in the organisation-wide guest notes. Invented data.
const HEADER = (bookings: string[]) => [
  'First Name',
  'Last Name',
  'Civility',
  'Email',
  'Phone',
  'Country',
  'Guest Status',
  'Email optin market',
  'Registration date optin mail',
  'SMS optin market',
  'Registration date optin SMS',
  'Mail optin review',
  'Registration date optin review mail',
  'SMS optin review',
  'Registration date optin review SMS',
  'Company',
  'Professional email',
  'Professional phone',
  'Birthdate',
  'Address',
  'City',
  'Zip',
  'Lang',
  'Has no show',
  'Is blacklisted',
  'Allergies notes',
  'Allergies tags',
  'Guest notes',
  'Guest tags',
  ...bookings,
  'Updated at',
  'Created at',
];
const row = (counts: string[]) => [
  'Anna',
  'Test',
  'Mrs',
  'anna@example.test',
  "'-",
  'NL',
  "'-",
  'no',
  "'-",
  'no',
  "'-",
  'no',
  "'-",
  'no',
  "'-",
  "'-",
  "'-",
  "'-",
  "'-",
  "'-",
  "'-",
  "'-",
  'nl',
  'Non',
  'Non',
  "'-",
  "'-",
  'Vaste gast',
  "'-",
  ...counts,
  '2026-11-01 10:11:12',
  '2024-03-02 09:08:07',
];
const csv = (bookings: string[], counts: string[]) =>
  [HEADER(bookings), row(counts)].map((r) => r.join(';')).join('\n');

describe('"Bookings number <location>" only for the import\'s own location', () => {
  it("the own column is the count; another location's column is not imported and not a note line", async () => {
    const r = await restaurant(app, 'codex-4-own');
    const name = (await owner.query<{ name: string }>('SELECT name FROM location WHERE id = $1', [r.scope.locationId]))
      .rows[0]!.name;
    const { proposed, job } = await dryRun(
      r,
      csv([`Bookings number ${name}`, 'Bookings number Elders'], ['7', '4321']),
      null,
    );
    const fields = Object.fromEntries((proposed.mapping?.entries ?? []).map((e) => [e.sourceColumn, e.targetField]));
    expect(fields[`Bookings number ${name}`]).toBe('guest.importedBookings');
    expect(fields['Bookings number Elders']).toBeNull();
    const rows = await owner.query<{ normalised_json: Record<string, unknown> }>(
      'SELECT normalised_json FROM import_record WHERE import_job_id = $1',
      [job.id],
    );
    expect(rows.rows[0]!.normalised_json).toMatchObject({ importedBookings: 7 });
    expect(JSON.stringify(rows.rows)).not.toContain('4321');
  });

  it('a single column of another location is not given to this one', async () => {
    const r = await restaurant(app, 'codex-4-other');
    const { proposed, job } = await dryRun(r, csv(['Bookings number Elders'], ['4321']), null);
    const entry = (proposed.mapping?.entries ?? []).find((e) => e.sourceColumn === 'Bookings number Elders');
    expect(entry?.targetField).toBeNull();
    const rows = await owner.query('SELECT normalised_json FROM import_record WHERE import_job_id = $1', [job.id]);
    expect(JSON.stringify(rows.rows)).not.toContain('4321');
  });

  it('a template learned at one location does not give its bookings column to a location with another name', async () => {
    const r = await restaurant(app, 'codex-4-template');
    const name = (await owner.query<{ name: string }>('SELECT name FROM location WHERE id = $1', [r.scope.locationId]))
      .rows[0]!.name;
    const first = await dryRun(r, csv([`Bookings number ${name}`], ['7']), null);
    await requestCommit(r, first.job);
    expect(await commits.runCommit(r.scope, first.job.id)).toBe('committed');
    // The organisation's templates are shared by its locations: the same export imported where the name differs.
    await owner.query('UPDATE location SET name = $2 WHERE id = $1', [r.scope.locationId, 'Elders']);
    const { proposed, job } = await dryRun(r, csv([`Bookings number ${name}`], ['4321']), null);
    // DR-194 (l), Alex 2026-12-21: the standard export is mapped by the built-in template, never the learned one.
    expect(proposed.template).toBeNull();
    expect(proposed.ai.outcome).toBe('template');
    const entry = (proposed.mapping?.entries ?? []).find((e) => e.sourceColumn === `Bookings number ${name}`);
    expect(entry?.targetField).toBeNull();
    const rows = await owner.query('SELECT normalised_json FROM import_record WHERE import_job_id = $1', [job.id]);
    expect(JSON.stringify(rows.rows)).not.toContain('4321');
  }, 60_000);

  // Codex delta review of ff79e6be, point 1: a template applied at another location is recomputed for that
  // location — its own column is the count, the other's is ignored and never a note. Both columns present.
  for (const learnedAs of ['proposed', 'note'] as const) {
    it(`a template learned at A (other column ${learnedAs === 'note' ? 'as a note' : 'not imported'}) applied at B: B's column is the count, A's is ignored`, async () => {
      const r = await restaurant(app, `codex-d1-${learnedAs}`);
      const a = await locationName(r);
      const header = [`Bookings number ${a}`, 'Bookings number Elders'];
      const first = await dryRunOverriding(r, csv(header, ['7', '4321']), {});
      await requestCommit(r, first.job);
      expect(await commits.runCommit(r.scope, first.job.id)).toBe('committed');
      if (learnedAs === 'note') {
        // A template learned before D1 (the API refuses that mapping since): A's view of the other column as a note.
        await owner.query(
          `UPDATE import_template
              SET entries_json = (SELECT jsonb_agg(CASE WHEN e->>'sourceColumn' = $2
                                                        THEN jsonb_set(e, '{targetField}', '"guest.noteField"')
                                                        ELSE e END)
                                    FROM jsonb_array_elements(entries_json) e)
            WHERE learned_from_job_id = $1`,
          [first.job.id, 'Bookings number Elders'],
        );
      }
      // The organisation's templates are shared by its locations: the same export imported at "Elders".
      await owner.query('UPDATE location SET name = $2 WHERE id = $1', [r.scope.locationId, 'Elders']);
      const { proposed, job } = await dryRun(r, csv(header, ['6789', '55']), null);
      expect(proposed.template).toMatchObject({ match: 'exact' });
      const fields = Object.fromEntries((proposed.mapping?.entries ?? []).map((e) => [e.sourceColumn, e.targetField]));
      expect(fields['Bookings number Elders']).toBe('guest.importedBookings');
      expect(fields[`Bookings number ${a}`]).toBeNull();
      const rows = await owner.query<{ normalised_json: Record<string, unknown> }>(
        'SELECT normalised_json FROM import_record WHERE import_job_id = $1',
        [job.id],
      );
      expect(rows.rows[0]!.normalised_json).toMatchObject({ importedBookings: 55 });
      expect(JSON.stringify(rows.rows)).not.toContain('6789');
      expect(JSON.stringify(rows.rows)).not.toContain('Bookings number');
    }, 60_000);
  }

  // Codex delta review of ff79e6be, point 2: two locations of the organisation with the same name — no guess.
  it('two locations with the same name: the column is ignored and the job says why', async () => {
    const r = await restaurant(app, 'codex-d2-twins');
    const a = await locationName(r);
    await owner.query(
      `INSERT INTO location (organisation_id, name, slug, public_slug, timezone, town, country)
       VALUES ($1, $2, 'tweede', 'pub-codex-d2-tweede', 'Europe/Amsterdam', 'Town', 'NL')`,
      [r.scope.organisationId, a.toUpperCase()],
    );
    const { proposed, job } = await dryRun(r, csv([`Bookings number ${a}`], ['4321']), null);
    const entry = (proposed.mapping?.entries ?? []).find((e) => e.sourceColumn === `Bookings number ${a}`);
    expect(entry?.targetField).toBeNull();
    expect(proposed.notes).toContainEqual({ code: 'bookings_location_ambiguous', count: 1 });
    const rows = await owner.query('SELECT normalised_json FROM import_record WHERE import_job_id = $1', [job.id]);
    expect(JSON.stringify(rows.rows)).not.toContain('4321');
  });

  // DR-194 (lead decision D1, 2026-12-20): a bookings column of another location can only be ignored.
  it('a bookings column of another location is refused for every field, also by hand (422)', async () => {
    const r = await restaurant(app, 'd1-block');
    const name = await locationName(r);
    const analysed = await requestAnalysis(
      r,
      await uploaded(
        r,
        'file.csv',
        Buffer.from(csv([`Bookings number ${name}`, 'Bookings number Elders'], ['7', '4321']), 'utf8'),
      ),
    );
    await runAnalysis({ ...deps(), ai: null }, r, analysed.id);
    const proposed = await getJob(r, analysed.id);
    expect(proposed.schema?.columns.find((c) => c.name === 'Bookings number Elders')?.otherLocation).toBe(true);
    expect(proposed.schema?.columns.find((c) => c.name === `Bookings number ${name}`)?.otherLocation).toBeFalsy();
    const entries = (target: string | null) =>
      (proposed.mapping?.entries ?? []).map((e) => ({
        sourceColumn: e.sourceColumn,
        targetField: e.sourceColumn === 'Bookings number Elders' ? target : e.targetField,
      }));
    for (const target of ['guest.noteField', 'guest.tags', 'reservation.noteField']) {
      const res = await r.admin.send(
        'post',
        r.path(`/imports/${proposed.id}/map`),
        { version: proposed.version, mappings: entries(target), valueMappings: proposed.mapping?.valueMappings ?? [] },
        { headers: idempotency() },
      );
      expect([res.status, codeOf(res)], target).toEqual([422, 'IMPORT_OTHER_LOCATION_COLUMN']);
    }
    // Ignoring it is allowed.
    const kept = await saveMapping(r, proposed, {
      mappings: entries(null),
      valueMappings: proposed.mapping?.valueMappings ?? [],
    });
    expect(kept.mapping?.entries.find((e) => e.sourceColumn === 'Bookings number Elders')?.targetField).toBeNull();
  });

  // Codex review of 3cc150ad, point 1: a job analysed before D1 has no flag on the column; the location is checked
  // again from the column's name and the job's location, at the mapping, the dry run and the commit.
  it('a job analysed before D1 (no flag) is checked again from the header: map, dry run and commit refuse', async () => {
    const r = await restaurant(app, 'd1-unflagged');
    const name = await locationName(r);
    const file = csv([`Bookings number ${name}`, 'Bookings number Elders'], ['7', '4321']);
    const analysed = await requestAnalysis(r, await uploaded(r, 'file.csv', Buffer.from(file, 'utf8')));
    await runAnalysis({ ...deps(), ai: null }, r, analysed.id);
    // As stored before D1: no otherLocation on any column.
    await owner.query(
      `UPDATE import_source
          SET schema_json = jsonb_set(schema_json, '{columns}',
                (SELECT jsonb_agg(c - 'otherLocation') FROM jsonb_array_elements(schema_json->'columns') c))
        WHERE import_job_id = $1`,
      [analysed.id],
    );
    const proposed = await getJob(r, analysed.id);
    expect(proposed.schema?.columns.some((c) => c.otherLocation)).toBe(false);
    const entries = (target: string | null) =>
      (proposed.mapping?.entries ?? []).map((e) => ({
        sourceColumn: e.sourceColumn,
        targetField: e.sourceColumn === 'Bookings number Elders' ? target : e.targetField,
      }));
    const refused = await r.admin.send(
      'post',
      r.path(`/imports/${proposed.id}/map`),
      { version: proposed.version, mappings: entries('guest.noteField'), valueMappings: [] },
      { headers: idempotency() },
    );
    expect([refused.status, codeOf(refused)]).toEqual([422, 'IMPORT_OTHER_LOCATION_COLUMN']);

    // A mapping saved before D1 that gives the column a field (written directly: the API refuses it now).
    const mapped = await saveMapping(r, proposed, { mappings: entries(null), valueMappings: [] });
    const giveNote = () =>
      owner.query(
        `UPDATE import_mapping SET target_field = 'guest.noteField'
          WHERE import_job_id = $1 AND mapping_version = $2 AND source_column = 'Bookings number Elders'`,
        [mapped.id, mapped.mapping!.version],
      );
    await giveNote();
    const dry = await sendDryRun(r, mapped, {});
    expect([dry.status, codeOf(dry)]).toEqual([422, 'IMPORT_OTHER_LOCATION_COLUMN']);

    // A dry run of the mapping as allowed, then the field given before the commit: the commit refuses.
    await owner.query(
      `UPDATE import_mapping SET target_field = NULL
        WHERE import_job_id = $1 AND mapping_version = $2 AND source_column = 'Bookings number Elders'`,
      [mapped.id, mapped.mapping!.version],
    );
    const requested = await requestDryRun(r, mapped, {});
    expect(await runDryRun(deps(), r, requested.id)).toBe('validated');
    const validated = await getJob(r, requested.id);
    await giveNote();
    const commit = await sendCommit(r, validated);
    expect([commit.status, codeOf(commit)]).toEqual([422, 'IMPORT_OTHER_LOCATION_COLUMN']);

    // A dry run already queued with such a mapping (before the deploy) leaves the column out in the worker.
    await owner.query(`UPDATE import_job SET status = 'validating' WHERE id = $1`, [mapped.id]);
    expect(await runDryRun(deps(), r, mapped.id)).toBe('validated');
    const rows = await owner.query('SELECT normalised_json FROM import_record WHERE import_job_id = $1', [mapped.id]);
    expect(JSON.stringify(rows.rows)).not.toContain('4321');
  }, 60_000);
});
