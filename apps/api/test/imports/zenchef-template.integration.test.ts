import type { INestApplication } from '@nestjs/common';
import { createDatabase, type Database, memoryObjectStore } from '@guestit/backend';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ImportCommitService } from '../../src/modules/import/import-commit.service';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import {
  fixtureAi,
  getJob,
  requestAnalysis,
  requestCommit,
  requestDryRun,
  runAnalysis,
  runDryRun,
  saveMapping,
  uploaded,
} from './imports-setup';

// DR-194 (l), Alex 2026-12-21 — the standard Zenchef guest export, against a
// real database: recognised by its header (the built-in template) without any
// AI call while the AI is on, and every row of the file with exactly one
// outcome. A synthetic file in exactly the Zenchef format (the 32 columns in
// the export's order, ';' separated, "'-" for an empty cell, "Oui"/"Non");
// every value is invented. The edge cases are those of the trial dry run:
// rows without a contact, an unreadable email, rows without a name, computed
// labels, source codes as tags and the computed guest status.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
let commits: ImportCommitService;
const clock = new FakeClock(new Date('2026-12-21T10:00:00.000Z'));
const store = memoryObjectStore();
const deps = () => ({ db: worker, store, now: () => clock.now() });

const HEADER = [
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
  'Bookings number pilotklant',
  'Updated at',
  'Created at',
];
const E = "'-";
/** One row of the export: every cell empty ("'-") but the given columns. */
const row = (values: Partial<Record<string, string>>) => HEADER.map((column) => values[column] ?? E);
const base = { 'Has no show': 'Non', 'Is blacklisted': 'Non', 'Created at': '2024-03-02 09:08:07' };
/** Every opt-in a yes, with its date: on a row without a contact of its own none may be recorded. */
const optedIn = {
  'Email optin market': 'Oui',
  'Registration date optin mail': '2025-05-06 05:08:09',
  'SMS optin market': 'Oui',
  'Registration date optin SMS': '2025-05-06 05:08:09',
  'Mail optin review': 'Oui',
  'Registration date optin review mail': '2025-05-06 05:08:09',
  'SMS optin review': 'Oui',
  'Registration date optin review SMS': '2025-05-06 05:08:09',
};

const ROWS = [
  // 1. Complete; the computed status and the frequency code are left out.
  row({
    ...base,
    'First Name': 'Anna',
    'Last Name': 'Proef',
    Email: 'anna@example.test',
    Phone: '+31612345671',
    'Guest Status': 'Excellent customer',
    'Guest tags': 'tags.new,Terras',
    'Bookings number pilotklant': '12',
  }),
  // 2. A name only, with a note and every opt-in a yes: a profile without contact and without
  //    consent (consent_other_contact); the no-show code is the no-show flag.
  row({
    ...base,
    ...optedIn,
    'First Name': 'Bram',
    'Last Name': 'Proef',
    'Guest notes': 'Komt altijd te laat',
    'Guest Status': 'Good customer',
    'Guest tags': 'tags.no_show',
    'Bookings number pilotklant': '1',
  }),
  // 3. An unreadable email next to a readable phone: the row goes on its phone.
  row({ ...base, 'First Name': 'Cas', 'Last Name': 'Proef', Email: 'geen-adres', Phone: '+31612345673' }),
  // 4. An unreadable email and no phone: a profile without contact.
  row({ ...base, 'First Name': 'Dirk', 'Last Name': 'Proef', Email: 'ook geen adres' }),
  // 5. No name, a company: the company's name (and no contact, so its opt-ins record nothing).
  row({ ...base, ...optedIn, Company: 'Bakkerij Proef', 'Guest Status': 'Good customer' }),
  // 6. No name, no company, a phone: "Onbekend".
  row({ ...base, Phone: '+31612345676', 'Guest Status': 'Very good customer' }),
  // 7. Nothing to make a guest of.
  row({ ...base, 'Guest Status': 'Normal customer', 'Bookings number pilotklant': '1' }),
  // 8. The English and Dutch frequency labels and an unknown code are left out; the own label stays.
  row({
    ...base,
    'First Name': 'Eva',
    'Last Name': 'Proef',
    Email: 'eva@example.test',
    'Guest tags': 'New,tags.vip_code,Nieuw,Wijnliefhebber',
  }),
  // 9. The same email as row 1: the same guest; its computed status and label are left out too.
  row({
    ...base,
    'First Name': 'Anna',
    'Last Name': 'Proef',
    Email: 'anna@example.test',
    'Guest Status': 'Excellent customer',
    'Guest tags': 'tags.new',
  }),
  // 10. A second guest with only a name: another profile (no duplicate check without a contact).
  row({ ...base, 'First Name': 'Bram', 'Last Name': 'Proef' }),
];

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

/** The file, with the bookings column under the test location's own name. */
async function fileFor(r: Restaurant): Promise<Buffer> {
  const { rows } = await owner.query<{ name: string }>('SELECT name FROM location WHERE id = $1', [r.scope.locationId]);
  const csv = [HEADER, ...ROWS].map((cells) => cells.join(';')).join('\n');
  return Buffer.from(csv.replace('Bookings number pilotklant', `Bookings number ${rows[0]!.name}`), 'utf8');
}

describe('the standard Zenchef guest export (DR-194 l)', () => {
  it('is mapped by the built-in template without an AI call, also with the AI on; every row has one outcome', async () => {
    const r = await restaurant(app, 'zenchef-template');
    const ai = fixtureAi(new Error('no AI call expected'));
    const analysed = await requestAnalysis(r, await uploaded(r, 'gastenexport.csv', await fileFor(r)));
    expect(await runAnalysis({ ...deps(), ai }, r, analysed.id)).toBe('analyzed');
    expect(ai.requests).toEqual([]);

    const { rows: jobs } = await owner.query(
      'SELECT ai_enabled, ai_outcome, source_platform, template_id FROM import_job WHERE id = $1',
      [analysed.id],
    );
    expect(jobs[0]).toEqual({
      ai_enabled: true,
      ai_outcome: 'template',
      source_platform: 'Zenchef',
      template_id: null,
    });
    const calls = await owner.query('SELECT 1 FROM import_ai_call WHERE import_job_id = $1', [analysed.id]);
    expect(calls.rowCount).toBe(0);
    const audit = await owner.query(
      `SELECT after_json->>'builtinTemplate' AS builtin FROM audit_event
        WHERE entity_id = $1 AND action = 'import.analyzed'`,
      [analysed.id],
    );
    expect(audit.rows).toEqual([{ builtin: 'zenchef-guest-export' }]);

    const proposed = await getJob(r, analysed.id);
    const entries = proposed.mapping?.entries ?? [];
    expect(entries).toHaveLength(32);
    expect(entries.filter((entry) => !entry.targetField)).toEqual([]);
    expect(entries.every((entry) => entry.origin === 'template')).toBe(true);
    expect(proposed.mapping?.valueMappings).toEqual([]);

    const mapped = await saveMapping(r, proposed, {
      mappings: entries.map((entry) => ({ sourceColumn: entry.sourceColumn, targetField: entry.targetField })),
      valueMappings: [],
    });
    const requested = await requestDryRun(r, mapped, { dietary: { lawfulBasis: 'consent' } });
    expect(await runDryRun(deps(), r, requested.id)).toBe('validated');
    const job = await getJob(r, requested.id);
    const preview = job.preview!;

    // Every row exactly once, with one guest outcome; the outcomes add up to the rows of the file.
    const { rows: records } = await owner.query<{ row_number: number; guest_action: string }>(
      'SELECT row_number, guest_action FROM import_record WHERE import_job_id = $1 AND run = $2 ORDER BY row_number',
      [job.id, preview.run],
    );
    expect(records.map((record) => record.row_number)).toEqual(ROWS.map((_, i) => i + 1));
    expect(preview.records).toBe(ROWS.length);
    expect(preview.rowOutcomes).toEqual({
      newProfile: 8,
      sameGuest: 1,
      existing: 0,
      contactOnly: 0,
      pending: 0,
      skipped: 1,
      noGuest: 0,
    });
    const outcomes = Object.values(preview.rowOutcomes!).reduce((sum, count) => sum + count, 0);
    expect(outcomes).toBe(preview.records);
    expect(records.map((record) => record.guest_action)).toEqual([
      'new',
      'new',
      'new',
      'new',
      'new',
      'new',
      'skip',
      'new',
      'new',
      'new',
    ]);

    expect(preview.invalid).toBe(1);
    expect(preview.guests).toMatchObject({
      new: 8,
      contactOnly: 0,
      possibleDuplicates: 1,
      withoutContact: 4,
      nameFromCompany: 1,
      nameUnknown: 1,
    });
    // No source code and no computed label among the tags the import brings.
    expect(preview.newGuestTags).toEqual(['Terras', 'Wijnliefhebber']);
    expect(preview.notices).toEqual(
      expect.arrayContaining([
        { field: 'guest.email', code: 'ignored_value', count: 2 },
        { field: 'guest.status', code: 'computed_value', count: 6 },
        { field: 'guest.tags', code: 'computed_value', count: 3 },
        { field: 'guest.tags', code: 'ignored_value', count: 1 },
      ]),
    );
    // The computed status is no field left unfilled on the row that joins an earlier one.
    expect(preview.notices ?? []).not.toContainEqual(
      expect.objectContaining({ field: 'guest.status', code: 'not_filled' }),
    );
    // The opt-ins of the two rows without a contact of their own are counted, not recorded.
    expect(preview.causes).toContainEqual({ cause: 'consent_other_contact', count: 2 });

    await requestCommit(r, job);
    expect(await commits.runCommit(r.scope, job.id)).toBe('committed');
    const { rows: guests } = await owner.query<{
      name: string;
      email: string | null;
      phone: string | null;
      tags: string[];
      notes: string | null;
    }>('SELECT name, email, phone, tags, notes FROM guest WHERE organisation_id = $1 ORDER BY name, phone, notes', [
      r.scope.organisationId,
    ]);
    expect(guests).toEqual([
      { name: 'Anna Proef', email: 'anna@example.test', phone: '+31612345671', tags: ['Terras'], notes: null },
      { name: 'Bakkerij Proef', email: null, phone: null, tags: [], notes: null },
      { name: 'Bram Proef', email: null, phone: null, tags: [], notes: 'Komt altijd te laat' },
      { name: 'Bram Proef', email: null, phone: null, tags: [], notes: null },
      { name: 'Cas Proef', email: null, phone: '+31612345673', tags: [], notes: null },
      { name: 'Dirk Proef', email: null, phone: null, tags: [], notes: null },
      { name: 'Eva Proef', email: 'eva@example.test', phone: null, tags: ['Wijnliefhebber'], notes: null },
      { name: 'Onbekend', email: null, phone: '+31612345676', tags: [], notes: null },
    ]);
    // The no-show code reached the source's no-show flag of Bram (row 2), the import names Zenchef.
    const history = await owner.query(
      `SELECT g.name, d.imported_bookings, d.imported_no_show, d.imported_source
         FROM guest_location_data d JOIN guest g ON g.id = d.guest_id
        WHERE d.organisation_id = $1 AND d.imported_no_show ORDER BY g.name`,
      [r.scope.organisationId],
    );
    expect(history.rows).toEqual([
      { name: 'Bram Proef', imported_bookings: 1, imported_no_show: true, imported_source: 'Zenchef' },
    ]);
    // No consent without a contact of its own (DR-187): the yeses of rows 2 and 5 recorded nothing.
    const consent = await owner.query('SELECT 1 FROM consent_event WHERE organisation_id = $1', [
      r.scope.organisationId,
    ]);
    expect(consent.rowCount).toBe(0);
    // Every row has one result after the commit too.
    const { rows: results } = await owner.query<{ result: string; n: number }>(
      `SELECT result, count(*)::int AS n FROM import_record
        WHERE import_job_id = $1 AND run = $2 GROUP BY result ORDER BY result`,
      [job.id, preview.run],
    );
    expect(results.reduce((sum, result) => sum + result.n, 0)).toBe(ROWS.length);

    // The same file a second time: the guests with a contact are found again, the four without one become
    // profiles again (nothing can join them, DR-194 l point 4); every row still has exactly one outcome.
    const again = await requestAnalysis(r, await uploaded(r, 'gastenexport-opnieuw.csv', await fileFor(r)));
    expect(await runAnalysis({ ...deps(), ai }, r, again.id)).toBe('analyzed');
    const againProposed = await getJob(r, again.id);
    const againMapped = await saveMapping(r, againProposed, {
      mappings: (againProposed.mapping?.entries ?? []).map((entry) => ({
        sourceColumn: entry.sourceColumn,
        targetField: entry.targetField,
      })),
      valueMappings: [],
    });
    const againRequested = await requestDryRun(r, againMapped, { dietary: { lawfulBasis: 'consent' } });
    expect(await runDryRun(deps(), r, againRequested.id)).toBe('validated');
    const second = (await getJob(r, againRequested.id)).preview!;
    expect(second.records).toBe(ROWS.length);
    const secondOutcomes = second.rowOutcomes!;
    expect(Object.values(secondOutcomes).reduce((sum, count) => sum + count, 0)).toBe(second.records);
    expect(secondOutcomes).toEqual({
      newProfile: 4,
      sameGuest: 0,
      existing: 5,
      contactOnly: 0,
      pending: 0,
      skipped: 1,
      noGuest: 0,
    });
    // The rows with a contact are found again as the very guests the first import made.
    const { rows: found } = await owner.query<{ row_number: number; name: string | null }>(
      `SELECT r.row_number, g.name FROM import_record r
         LEFT JOIN guest g ON g.id::text = r.plan_json->'guest'->>'guestId'
        WHERE r.import_job_id = $1 AND r.run = $2 AND r.guest_action IN ('existing', 'update')
        ORDER BY r.row_number`,
      [againRequested.id, second.run],
    );
    expect(found).toEqual([
      { row_number: 1, name: 'Anna Proef' },
      { row_number: 3, name: 'Cas Proef' },
      { row_number: 6, name: 'Onbekend' },
      { row_number: 8, name: 'Eva Proef' },
      { row_number: 9, name: 'Anna Proef' },
    ]);
    expect(second.guests).toMatchObject({ withoutContact: 4 });
  });
});
