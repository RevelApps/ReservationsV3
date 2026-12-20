import type { INestApplication } from '@nestjs/common';
import type { ImportJob } from '@guestit/contracts';
import { createDatabase, type Database, memoryObjectStore } from '@guestit/backend';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ImportCommitService } from '../../src/modules/import/import-commit.service';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import {
  getJob,
  requestAnalysis,
  requestCommit,
  requestDryRun,
  runAnalysis,
  runDryRun,
  saveMapping,
  sendRollback,
  uploaded,
} from './imports-setup';

// DR-189 (part 2) — the rest of a Zenchef guest export (invented data),
// against a real database:
//   - the country (code or name in nl/en/de/fr); a phone without a country
//     code is read in the row's country, else the organisation's;
//   - the birthday as day and month: the year of "Birthdate" is never stored;
//   - street, postal code and town as the invoice details (name: the company,
//     else the guest), whole or not at all, never over existing ones;
//   - several columns as note lines "<column>: <value>", never cut: over the
//     limit the lines are left out with a notice;
//   - what cannot be read is left out with the notice ignored_value; the row
//     is still imported;
//   - on an existing profile only where it has none; the rollback reverts it.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
let commits: ImportCommitService;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const store = memoryObjectStore();
const deps = () => ({ db: worker, store, now: () => clock.now() });

const LONG = 'n'.repeat(3990);
const FILE = [
  'First name;Last name;Company;Email;Phone;Country;Birthdate;Address;Zipcode;City;Notes;Favourite table;Wine',
  // Anna exists with a country and invoice details: only the birthday is filled.
  'Anna;de Vries;;anna@example.test;;Deutschland;1979-11-03;Ander 9;9999 ZZ;Elders;;;',
  'Bram;Bakker;;bram@example.test;0471 23 45 67;België;1985-07-14;Kerkstraat 1;2000;Antwerpen;Vaste gast;Raam;Rood',
  'Carla;Claes;Claes BV;carla@example.test;0612340001;Atlantis;1985-02-30;Markt 3;;Gent;;;Wit',
  `Daan;Dekker;Dekker BV;daan@example.test;;NL;29-02;Dam 2;1012 JS;Amsterdam;${LONG};Hoek;Rosé`,
].join('\n');

const MAPPINGS = [
  ['First name', 'guest.firstName'],
  ['Last name', 'guest.lastName'],
  ['Company', 'guest.companyName'],
  ['Email', 'guest.email'],
  ['Phone', 'guest.phone'],
  ['Country', 'guest.country'],
  ['Birthdate', 'guest.birthday'],
  ['Address', 'guest.addressLine'],
  ['Zipcode', 'guest.postalCode'],
  ['City', 'guest.town'],
  ['Notes', 'guest.notes'],
  // Two columns to one note field: allowed for the note fields only.
  ['Favourite table', 'guest.noteField'],
  ['Wine', 'guest.noteField'],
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

let counter = 0;
const ANNA_INVOICE = { name: 'Anna BV', address: 'Bestaand 1\n1000 AA Stad' };

async function withAnna(): Promise<{ r: Restaurant; anna: string }> {
  counter += 1;
  const r = await restaurant(app, `guest-fields-2-${counter}`);
  const { rows } = await owner.query<{ id: string }>(
    `INSERT INTO guest (organisation_id, name, email, country, invoice_details, last_activity_at)
     VALUES ($1, 'Anna de Vries', 'anna@example.test', 'NL', $2, '2025-01-01T00:00:00Z') RETURNING id`,
    [r.scope.organisationId, JSON.stringify(ANNA_INVOICE)],
  );
  return { r, anna: rows[0]!.id };
}

async function ready(r: Restaurant): Promise<ImportJob> {
  const job = await requestAnalysis(r, await uploaded(r, 'zenchef-guests.csv', Buffer.from(FILE, 'utf8')));
  await runAnalysis({ ...deps(), ai: null }, r, job.id);
  const mapped = await saveMapping(r, await getJob(r, job.id), { mappings: MAPPINGS, valueMappings: [] });
  const requested = await requestDryRun(r, mapped);
  expect(await runDryRun(deps(), r, requested.id)).toBe('validated');
  return getJob(r, requested.id);
}

async function profiles(r: Restaurant) {
  const { rows } = await owner.query(
    `SELECT name, phone, country, birth_month, birth_day, invoice_details, notes, archived_at IS NOT NULL AS archived
     FROM guest WHERE organisation_id = $1 ORDER BY name`,
    [r.scope.organisationId],
  );
  return rows as {
    name: string;
    phone: string | null;
    country: string | null;
    birth_month: number | null;
    birth_day: number | null;
    invoice_details: Record<string, unknown> | null;
    notes: string | null;
    archived: boolean;
  }[];
}

describe('country, birthday, address and note lines of a Zenchef guest export (DR-189 part 2)', () => {
  it('the dry run imports every row and counts what it leaves out', async () => {
    const { r } = await withAnna();
    const job = await ready(r);
    expect(job.preview?.invalid).toBe(0);
    expect(job.preview?.guests).toMatchObject({ new: 3, updated: 1 });
    expect(job.preview?.notices).toEqual(
      expect.arrayContaining([
        { field: 'guest.country', code: 'ignored_value', count: 1 },
        { field: 'guest.birthday', code: 'ignored_value', count: 1 },
        { field: 'guest.addressLine', code: 'ignored_value', count: 1 },
        { field: 'guest.noteField', code: 'too_long', count: 1 },
        // Anna keeps her own country and invoice details: the file's do not reach her.
        { field: 'guest.country', code: 'not_filled', count: 1 },
        { field: 'guest.addressLine', code: 'not_filled', count: 1 },
      ]),
    );
    expect(job.preview?.notices).toHaveLength(6);
  });

  it('commits them; never a year, never a cut note, never over what a profile has', async () => {
    const { r, anna } = await withAnna();
    const job = await ready(r);
    await requestCommit(r, job);
    expect(await commits.runCommit(r.scope, job.id)).toBe('committed');

    const rows = await profiles(r);
    const by = Object.fromEntries(rows.map((row) => [row.name, row]));
    expect(by['Anna de Vries']).toMatchObject({
      country: 'NL',
      birth_month: 11,
      birth_day: 3,
      invoice_details: ANNA_INVOICE,
    });
    expect(by['Bram Bakker']).toMatchObject({
      phone: '+32471234567',
      country: 'BE',
      birth_month: 7,
      birth_day: 14,
      invoice_details: expect.objectContaining({ name: 'Bram Bakker', address: 'Kerkstraat 1\n2000 Antwerpen' }),
      notes: 'Vaste gast\nFavourite table: Raam\nWine: Rood',
    });
    expect(by['Carla Claes']).toMatchObject({
      phone: '+31612340001',
      country: null,
      birth_month: null,
      birth_day: null,
      invoice_details: null,
      notes: 'Wine: Wit',
    });
    expect(by['Daan Dekker']).toMatchObject({
      country: 'NL',
      birth_month: 2,
      birth_day: 29,
      invoice_details: expect.objectContaining({ name: 'Dekker BV', address: 'Dam 2\n1012 JS Amsterdam' }),
      notes: LONG,
    });
    // Only the stored values (ids and timestamps could hold any digits).
    const stored = await owner.query(
      `SELECT g.name, g.notes, g.invoice_details, g.birth_month, g.birth_day, g.country FROM guest g
       WHERE g.organisation_id = $1`,
      [r.scope.organisationId],
    );
    const records = await owner.query(`SELECT normalised_json FROM import_record WHERE import_job_id = $1`, [job.id]);
    const everything = JSON.stringify([stored.rows, records.rows]);
    for (const year of ['1979', '1985']) expect(everything).not.toContain(year);

    const { rows: filled } = await owner.query<{ after: { fields: string[] } }>(
      `SELECT after_json AS after FROM audit_event WHERE entity_id = $1 AND action = 'guest.updated'`,
      [anna],
    );
    expect(filled.map((row) => row.after.fields)).toEqual([['first_name', 'last_name', 'birth_month', 'birth_day']]);
  });

  it('reservation note lines within 1000 characters; the dietary line keeps its room in the guest notes', async () => {
    counter += 1;
    const r = await restaurant(app, `guest-fields-2-${counter}`);
    const notes = 'g'.repeat(3970);
    const file = [
      'Datum;Tijd;Personen;Naam;E-mail;Opmerking;Gelegenheid;Kinderstoel;Notities;Extra;Dieet',
      '14-10-2026;19:00;2;Eva Eik;eva@example.test;Bij het raam;Verjaardag;ja;;;',
      `14-10-2026;19:30;2;Fien Fok;fien@example.test;${'r'.repeat(990)};Jubileum;;${notes};x;Notenallergie`,
    ].join('\n');
    const job = await requestAnalysis(r, await uploaded(r, 'reservations.csv', Buffer.from(file, 'utf8')));
    await runAnalysis({ ...deps(), ai: null }, r, job.id);
    const mapped = await saveMapping(r, await getJob(r, job.id), {
      mappings: [
        { sourceColumn: 'Datum', targetField: 'reservation.date' },
        { sourceColumn: 'Tijd', targetField: 'reservation.time' },
        { sourceColumn: 'Personen', targetField: 'reservation.partySize' },
        { sourceColumn: 'Naam', targetField: 'guest.name' },
        { sourceColumn: 'E-mail', targetField: 'guest.email' },
        { sourceColumn: 'Opmerking', targetField: 'reservation.note' },
        { sourceColumn: 'Gelegenheid', targetField: 'reservation.noteField' },
        { sourceColumn: 'Kinderstoel', targetField: 'reservation.noteField' },
        { sourceColumn: 'Notities', targetField: 'guest.notes' },
        { sourceColumn: 'Extra', targetField: 'guest.noteField' },
        { sourceColumn: 'Dieet', targetField: 'guest.dietary' },
      ],
      valueMappings: [],
    });
    const requested = await requestDryRun(r, mapped, {
      dietary: { lawfulBasis: 'consent' },
      occupancy: 'without_table',
    });
    expect(await runDryRun(deps(), r, requested.id)).toBe('validated');
    const ready = await getJob(r, requested.id);
    expect(ready.preview?.notices).toEqual(
      expect.arrayContaining([
        { field: 'reservation.noteField', code: 'too_long', count: 1 },
        { field: 'guest.noteField', code: 'too_long', count: 1 },
      ]),
    );
    await requestCommit(r, ready);
    expect(await commits.runCommit(r.scope, ready.id)).toBe('committed');
    const { rows: bookings } = await owner.query<{ guest_name: string; note: string | null }>(
      `SELECT guest_name, note FROM reservation WHERE organisation_id = $1 ORDER BY guest_name`,
      [r.scope.organisationId],
    );
    expect(bookings).toEqual([
      { guest_name: 'Eva Eik', note: 'Bij het raam\nGelegenheid: Verjaardag\nKinderstoel: ja' },
      { guest_name: 'Fien Fok', note: 'r'.repeat(990) },
    ]);
    const { rows: fien } = await owner.query<{ notes: string }>(
      `SELECT notes FROM guest WHERE organisation_id = $1 AND name = 'Fien Fok'`,
      [r.scope.organisationId],
    );
    expect(fien[0]!.notes).toBe(`${notes}\nDieet/allergie: Notenallergie`);
  });

  it('the rollback reverts what was filled on the existing profile', async () => {
    const { r } = await withAnna();
    const job = await ready(r);
    await requestCommit(r, job);
    expect(await commits.runCommit(r.scope, job.id)).toBe('committed');
    expect((await sendRollback(r, await getJob(r, job.id), 'Wrong file')).status).toBe(202);
    expect(await commits.runRollback(r.scope, job.id)).toBe('rolled_back');
    const anna = (await profiles(r)).find((p) => p.name === 'Anna de Vries');
    expect(anna).toMatchObject({
      country: 'NL',
      birth_month: null,
      birth_day: null,
      invoice_details: ANNA_INVOICE,
      archived: false,
    });
  });
});
