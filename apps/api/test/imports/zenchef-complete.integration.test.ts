import type { INestApplication } from '@nestjs/common';
import { Guest } from '@guestit/contracts';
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

// DR-194 — a Zenchef guest export imported completely, against a real
// database, with the AI off: the deterministic header pass maps all 32
// columns (none on "do not import", none to a reservation field), the dry run
// counts every value it cannot read per field and code, the commit stores the
// new fields (customer since in the location's zone, the source's own history,
// review consent, allergies only with the dietary permission and unconfirmed)
// and the rollback removes them. Every value is invented; the value shapes are
// those of a real export ("'-" for an empty cell, "Non"/"Oui", "yes"/"no").

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
let commits: ImportCommitService;
const clock = new FakeClock(new Date('2026-12-20T10:00:00.000Z'));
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
  'Bookings number Testzaak',
  'Updated at',
  'Created at',
];
const E = "'-";
const ROWS = [
  // Anna: everything readable; allergies; consent to marketing and to review requests, dated.
  [
    'Anna',
    'Voorbeeld',
    'Mrs',
    'anna@example.test',
    '+31612345671',
    'NL',
    'Good customer',
    'yes',
    '2025-05-06 07:08:09',
    'no',
    E,
    'yes',
    '2025-05-07 08:09:10',
    'no',
    E,
    E,
    E,
    E,
    E,
    E,
    E,
    E,
    'nl',
    'Oui',
    'Non',
    'Ernstig',
    'Gluten, Pinda',
    'Vaste gast',
    'Terras',
    '12',
    '2026-11-01 10:11:12',
    '2024-03-02 09:08:07',
  ],
  // Bram: markers only where Zenchef has nothing; a no to review requests.
  [
    'Bram',
    'Proef',
    'Mx',
    'bram@example.test',
    E,
    'BE',
    'Excellent customer',
    'no',
    E,
    'no',
    E,
    'no',
    E,
    'no',
    E,
    E,
    E,
    E,
    E,
    E,
    E,
    E,
    'fr',
    'Non',
    'Non',
    E,
    E,
    E,
    E,
    '0',
    '2026-10-01 10:11:12',
    '2023-01-02 03:04:05',
  ],
  // Chris: every optional value unreadable — each one a notice, the row still valid.
  [
    'Chris',
    'Test',
    'Professor',
    'chris@example.test',
    E,
    'NL',
    'Regular customer',
    'yes',
    E,
    'no',
    E,
    'misschien',
    'gisteren',
    'no',
    E,
    E,
    E,
    E,
    '31-02-1990',
    E,
    E,
    E,
    'nl',
    'soms',
    'Non',
    E,
    E,
    E,
    E,
    'veel',
    'ooit',
    'onbekend',
  ],
];
const csv = [HEADER, ...ROWS].map((row) => row.join(';')).join('\n');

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

// "Bookings number <location>" is the count only under the import's own location name
// (Codex review of e960dd01, point 4): the file carries the name of the test's location.
async function fileFor(r: Restaurant): Promise<string> {
  const { rows } = await owner.query<{ name: string }>('SELECT name FROM location WHERE id = $1', [r.scope.locationId]);
  return csv.replace('Bookings number Testzaak', `Bookings number ${rows[0]!.name}`);
}

async function dryRun(r: Restaurant, body: object = {}) {
  const file = await fileFor(r);
  const analysed = await requestAnalysis(r, await uploaded(r, 'zenchef.csv', Buffer.from(file, 'utf8')));
  await runAnalysis({ ...deps(), ai: null }, r, analysed.id);
  const proposed = await getJob(r, analysed.id);
  const entries = proposed.mapping?.entries ?? [];
  const mapped = await saveMapping(r, proposed, {
    mappings: entries.map((entry) => ({ sourceColumn: entry.sourceColumn, targetField: entry.targetField })),
    valueMappings: proposed.mapping?.valueMappings ?? [],
  });
  const requested = await requestDryRun(r, mapped, body);
  expect(await runDryRun(deps(), r, requested.id)).toBe('validated');
  return { entries, job: await getJob(r, requested.id) };
}

const sorted = <T extends { field: string; code: string }>(list: readonly T[]) =>
  [...list].sort((a, b) => `${a.field}${a.code}`.localeCompare(`${b.field}${b.code}`));

describe('a Zenchef guest export, completely (DR-194)', () => {
  it('with the AI off every column has a guest field; nothing is invalid; every unreadable value is counted', async () => {
    const r = await restaurant(app, 'zenchef-complete');
    const { entries, job } = await dryRun(r);
    expect(entries).toHaveLength(32);
    expect(entries.filter((entry) => !entry.targetField)).toEqual([]);
    expect(entries.filter((entry) => entry.targetField?.startsWith('reservation.'))).toEqual([]);
    expect(Object.fromEntries(entries.map((entry) => [entry.sourceColumn, entry.targetField]))).toMatchObject({
      'Guest tags': 'guest.tags',
      'Allergies tags': 'guest.allergens',
      'Allergies notes': 'guest.allergyText',
      'Bookings number Restaurant zenchef-complete': 'guest.importedBookings',
      'Has no show': 'guest.importedNoShow',
      'Created at': 'guest.customerSince',
      'Updated at': 'guest.lastActivityAt',
      'Registration date optin review mail': 'guest.reviewEmailConsentAt',
    });
    expect(job.preview?.invalid).toBe(0);
    expect(job.preview?.guests.new).toBe(3);
    // Without the dietary permission the allergies are not imported: counted, never silent.
    expect(job.preview?.causes).toContainEqual({ cause: 'dietary_skipped', count: 1 });
    // Each value that cannot be read, per field and code (Chris's row; never a marker "'-").
    expect(sorted(job.preview?.notices ?? [])).toEqual(
      sorted([
        { field: 'guest.birthday', code: 'ignored_value', count: 1 },
        { field: 'guest.customerSince', code: 'ignored_value', count: 1 },
        { field: 'guest.importedBookings', code: 'ignored_value', count: 1 },
        { field: 'guest.importedNoShow', code: 'ignored_value', count: 1 },
        { field: 'guest.lastActivityAt', code: 'ignored_value', count: 1 },
        { field: 'guest.reviewEmailConsent', code: 'ignored_value', count: 1 },
        { field: 'guest.reviewEmailConsentAt', code: 'ignored_value', count: 1 },
        { field: 'guest.salutation', code: 'ignored_value', count: 1 },
        { field: 'guest.status', code: 'ignored_value', count: 1 },
        // DR-194 (l), Alex 2026-12-21: Zenchef's computed status (Anna's and Bram's) is left out.
        { field: 'guest.status', code: 'computed_value', count: 2 },
      ]),
    );
  });

  it('the commit stores every new field; allergies only with the permission; the rollback removes them', async () => {
    const r = await restaurant(app, 'zenchef-complete-commit');
    const { job } = await dryRun(r, { dietary: { lawfulBasis: 'consent' } });
    expect(job.preview?.invalid).toBe(0);
    expect(job.preview?.causes ?? []).not.toContainEqual(expect.objectContaining({ cause: 'dietary_skipped' }));
    await requestCommit(r, job);
    expect(await commits.runCommit(r.scope, job.id)).toBe('committed');

    const { rows: guests } = await owner.query<{ id: string; name: string; since: string | null; tags: string[] }>(
      `SELECT g.id, g.name, g.tags,
              to_char(g.customer_since AT TIME ZONE l.timezone, 'YYYY-MM-DD HH24:MI') AS since
         FROM guest g JOIN location l ON l.id = $2
        WHERE g.organisation_id = $1 ORDER BY g.email`,
      [r.scope.organisationId, r.scope.locationId],
    );
    // Customer since: the naive time of the file, read in the location's zone (seconds dropped).
    expect(guests.map((g) => [g.name, g.since])).toEqual([
      ['Anna Voorbeeld', '2024-03-02 09:08'],
      ['Bram Proef', '2023-01-02 03:04'],
      ['Chris Test', null],
    ]);
    const anna = guests[0]!.id;
    // DR-194 (l), Alex 2026-12-21: the computed status is no tag.
    expect(guests[0]!.tags).not.toContain('Good');
    const history = await owner.query(
      `SELECT g.name, d.imported_bookings, d.imported_no_show, d.imported_source, d.visits, d.no_shows
         FROM guest_location_data d JOIN guest g ON g.id = d.guest_id
        WHERE d.organisation_id = $1 AND d.imported_job_id = $2 ORDER BY g.email`,
      [r.scope.organisationId, job.id],
    );
    // As given, apart from our own counts.
    expect(history.rows).toEqual([
      {
        name: 'Anna Voorbeeld',
        imported_bookings: 12,
        imported_no_show: true,
        imported_source: 'Zenchef',
        visits: 0,
        no_shows: 0,
      },
      {
        name: 'Bram Proef',
        imported_bookings: 0,
        imported_no_show: false,
        imported_source: 'Zenchef',
        visits: 0,
        no_shows: 0,
      },
    ]);
    const allergy = await owner.query(
      'SELECT guest_id, allergens, text, source, confirmed_at FROM guest_allergy WHERE organisation_id = $1',
      [r.scope.organisationId],
    );
    expect(allergy.rows).toEqual([
      { guest_id: anna, allergens: ['gluten', 'peanuts'], text: 'Ernstig', source: 'import', confirmed_at: null },
    ]);
    const consent = await owner.query(
      `SELECT g.name, c.kind, c.granted, to_char(c.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS') AS at
         FROM consent_event c JOIN guest g ON g.id = c.guest_id
        WHERE c.organisation_id = $1 ORDER BY g.email, c.kind`,
      [r.scope.organisationId],
    );
    // A yes from the row's own email only; a no records nothing (DR-187); Chris's unreadable review opt-in is no yes.
    expect(consent.rows).toEqual([
      { name: 'Anna Voorbeeld', kind: 'marketing', granted: true, at: '2025-05-06 05:08:09' },
      // A consent date keeps its seconds (Codex delta review of ff79e6be, point 3).
      { name: 'Anna Voorbeeld', kind: 'review_email', granted: true, at: '2025-05-07 06:09:10' },
      { name: 'Chris Test', kind: 'marketing', granted: true, at: '2026-12-20 10:00:00' },
    ]);

    // The guest detail shows it; the list and the search never carry the allergies.
    const detail = await r.admin.send('get', `/orgs/${r.scope.organisationId}/guests/${anna}`);
    expect(detail.status, JSON.stringify(detail.body)).toBe(200);
    const guest = Guest.parse(detail.body);
    expect(guest.allergies).toEqual([
      { allergens: ['gluten', 'peanuts'], text: 'Ernstig', source: 'import', confirmedAt: null },
    ]);
    expect(guest.reviewConsent).toContainEqual({
      kind: 'review_email',
      granted: true,
      since: '2025-05-07T06:09:10.000Z',
    });
    expect(guest.locations.find((l) => l.locationId === r.scope.locationId)).toMatchObject({
      importedBookings: 12,
      importedNoShow: true,
      visits: 0,
    });
    for (const path of ['/guests', '/guests?q=Anna', '/guests?q=Ernstig']) {
      const list = await r.admin.send('get', `/orgs/${r.scope.organisationId}${path}`);
      expect(list.status, path).toBe(200);
      expect(JSON.stringify(list.body), path).not.toMatch(/Ernstig|peanuts|gluten|allerg/i);
    }
    // Health data never reaches the audit trail.
    const audit = await owner.query('SELECT before_json, after_json FROM audit_event WHERE organisation_id = $1', [
      r.scope.organisationId,
    ]);
    expect(JSON.stringify(audit.rows)).not.toMatch(/Ernstig|peanuts|gluten/i);

    const done = await getJob(r, job.id);
    expect((await sendRollback(r, done, 'Wrong file')).status).toBe(202);
    expect(await commits.runRollback(r.scope, job.id)).toBe('rolled_back');
    expect(
      (await owner.query('SELECT 1 FROM guest_allergy WHERE organisation_id = $1', [r.scope.organisationId])).rowCount,
    ).toBe(0);
    const after = await owner.query(
      `SELECT count(*)::int AS n FROM guest_location_data
        WHERE organisation_id = $1 AND (imported_bookings IS NOT NULL OR imported_no_show IS NOT NULL OR imported_job_id IS NOT NULL)`,
      [r.scope.organisationId],
    );
    expect(after.rows[0].n).toBe(0);
  });

  it('allergies are row-level secured per organisation; another organisation never sees them', async () => {
    const a = await restaurant(app, 'zenchef-allergy-a');
    const b = await restaurant(app, 'zenchef-allergy-b');
    const { rows } = await owner.query<{ id: string }>(
      `INSERT INTO guest (organisation_id, name, email) VALUES ($1, 'Allergie Gast', 'allergie@example.test') RETURNING id`,
      [a.scope.organisationId],
    );
    const guestId = rows[0]!.id;
    await owner.query(
      `INSERT INTO guest_allergy (guest_id, organisation_id, allergens, text, source, confirmed_at)
       VALUES ($1, $2, '{milk}', NULL, 'staff', NULL)`,
      [guestId, a.scope.organisationId],
    );
    const appClient = new Client({ connectionString: tdb.appUrl });
    await appClient.connect();
    try {
      await appClient.query('BEGIN');
      await appClient.query("SELECT set_config('app.organisation_id', $1, true)", [b.scope.organisationId]);
      expect((await appClient.query('SELECT count(*)::int AS n FROM guest_allergy')).rows[0].n).toBe(0);
      await expect(
        appClient.query(
          `INSERT INTO guest_allergy (guest_id, organisation_id, allergens, source) VALUES ($1, $2, '{eggs}', 'staff')`,
          [guestId, a.scope.organisationId],
        ),
      ).rejects.toThrow(/row-level security/);
      await appClient.query('ROLLBACK');
      await appClient.query('BEGIN');
      await appClient.query("SELECT set_config('app.organisation_id', $1, true)", [a.scope.organisationId]);
      expect((await appClient.query('SELECT allergens FROM guest_allergy')).rows).toEqual([{ allergens: ['milk'] }]);
      // Only the 14 EU keys.
      await expect(
        appClient.query(`UPDATE guest_allergy SET allergens = '{chocolate}' WHERE guest_id = $1`, [guestId]),
      ).rejects.toThrow(/guest_allergy_allergens_check/);
      await appClient.query('ROLLBACK');
    } finally {
      await appClient.end();
    }
    const foreign = await b.admin.send('get', `/orgs/${a.scope.organisationId}/guests/${guestId}`);
    expect([403, 404]).toContain(foreign.status);
    expect(JSON.stringify(foreign.body)).not.toContain('milk');
  });

  it('a reservation row with a valid email and an unreadable phone is imported without the phone (counted)', async () => {
    const r = await restaurant(app, 'phone-drop');
    const file = [
      'Datum;Tijd;Personen;Naam;E-mail;Telefoon',
      '2027-01-15;19:00;2;Testgast Een;een@example.test;12',
      '2027-01-15;19:30;2;Testgast Twee;;abc',
    ].join('\n');
    const analysed = await requestAnalysis(r, await uploaded(r, 'reserveringen.csv', Buffer.from(file, 'utf8')));
    await runAnalysis({ ...deps(), ai: null }, r, analysed.id);
    const mapped = await saveMapping(r, await getJob(r, analysed.id), {
      mappings: [
        ['Datum', 'reservation.date'],
        ['Tijd', 'reservation.time'],
        ['Personen', 'reservation.partySize'],
        ['Naam', 'guest.name'],
        ['E-mail', 'guest.email'],
        ['Telefoon', 'guest.phone'],
      ].map(([sourceColumn, targetField]) => ({ sourceColumn: sourceColumn!, targetField: targetField! })),
      valueMappings: [],
    });
    const requested = await requestDryRun(r, mapped);
    expect(await runDryRun(deps(), r, requested.id)).toBe('validated');
    const job = await getJob(r, requested.id);
    const { rows } = await owner.query<{ row_number: number; causes: string[]; plan_json: unknown }>(
      'SELECT row_number, causes, plan_json FROM import_record WHERE import_job_id = $1 ORDER BY row_number',
      [job.id],
    );
    const issuesOf = (plan: unknown) => (plan as { issues: { field: string; code: string }[] }).issues;
    // Row 1 (valid email): the phone is left out with a notice; the row is imported (a new guest, a booking).
    expect(issuesOf(rows[0]!.plan_json)).toEqual([{ field: 'guest.phone', code: 'ignored_value' }]);
    expect(rows[0]!.causes).not.toContain('invalid');
    // Row 2 (no email): unchanged, invalid for its phone.
    expect(rows[1]!.causes).toContain('invalid');
    expect(issuesOf(rows[1]!.plan_json)).toContainEqual({ field: 'guest.phone', code: 'invalid_value' });
    expect(job.preview?.notices).toEqual([{ field: 'guest.phone', code: 'ignored_value', count: 1 }]);
  });
});
