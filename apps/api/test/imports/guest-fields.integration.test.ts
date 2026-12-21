import type { INestApplication } from '@nestjs/common';
import { ImportJob } from '@guestit/contracts';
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

// DR-189 (part 1) — guest fields of a Zenchef guest export (invented data),
// against a real database:
//   - salutation and guest status without any value mapping and without the
//     AI (Mr, Mrs, Ms, Normal, Excellent, Very good, Issue are known values);
//     first and last name beside the full name, the company; on an existing
//     profile only where it has none;
//   - the guest status as a staff-only tag (Normal: none);
//   - the SMS opt-in columns are in the file but not mapped: no consent
//     event is written;
//   - a professional email or phone is used only without an own one and only
//     when no other row and no live profile has it: a shared one is left out
//     with the notice shared_value and joins or matches nothing;
//   - the last activity of a new profile from the file (future → import
//     moment); the dry run counts new profiles already past retention;
//   - the rollback reverts what was filled on the existing profile.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
let commits: ImportCommitService;
// Retention default 60 months: the cutoff is 2021-09-24T10:00Z.
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const NOW = '2026-09-24T10:00:00.000Z';
const store = memoryObjectStore();
const deps = () => ({ db: worker, store, now: () => clock.now() });

const FILE = [
  'First name;Last name;Civility;Company;Email;Phone;Professional email;Professional phone;Guest Status;SMS optin market;Registration date optin SMS;Updated at',
  'Bram;Bakker;Mr;;bram@example.test;0612340001;;;Excellent;yes;2026-01-24 08:06;2020-03-01 10:00',
  'Carla;Claes;Ms;Claes BV;carla@example.test;;;;Very good;no;;2026-05-01 12:00',
  'Bram;Bakker;Mr;;bram@example.test;;;;;yes;2025-01-01 00:00;',
  'Anna;de Vries;Mrs;;anna@example.test;;;;Issue;yes;;2019-01-01 00:00',
  // Fleur and Gijs share an office email (in the file); Ivo's is a live profile's (Kees).
  'Fleur;Faber;;;;0612340002;office@example.test;;Normal;;;2031-01-01 00:00',
  'Gijs;Groen;;;;0612340003;office@example.test;;;;;',
  'Hanna;Hof;Mrs;;hanna@example.test;0612340004;;;;yes;2031-01-01 12:00;',
  'Ivo;Ivens;;;;0612340005;kees@example.test;;;;;',
  // Jan's professional email and phone are his alone: used.
  'Jan;Jansen;;;;;jan.work@example.test;0201234567;;;;',
].join('\n');

const MAPPINGS = [
  ['First name', 'guest.firstName'],
  ['Last name', 'guest.lastName'],
  ['Civility', 'guest.salutation'],
  ['Company', 'guest.companyName'],
  ['Email', 'guest.email'],
  ['Phone', 'guest.phone'],
  ['Professional email', 'guest.emailAlt'],
  ['Professional phone', 'guest.phoneAlt'],
  ['Guest Status', 'guest.status'],
  ['Updated at', 'guest.lastActivityAt'],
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

/**
 * A restaurant whose guest Anna exists with a last name and opted out of SMS
 * before the import, and whose guest Kees has the email Ivo's row gives as
 * professional email.
 */
async function withAnna(): Promise<{ r: Restaurant; anna: string }> {
  counter += 1;
  const r = await restaurant(app, `guest-fields-${counter}`);
  const { rows } = await owner.query<{ id: string }>(
    `INSERT INTO guest (organisation_id, name, email, last_name, last_activity_at)
     VALUES ($1, 'Anna de Vries', 'anna@example.test', 'Bestaand', '2025-01-01T00:00:00Z') RETURNING id`,
    [r.scope.organisationId],
  );
  const anna = rows[0]!.id;
  await owner.query(
    `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at, email_key, phone_key)
     VALUES ($1, $2, 'sms', false, 'guest', '2025-05-01T10:00:00Z', (SELECT consent_email_key(email_key) FROM guest WHERE id = $2), (SELECT consent_phone_key(phone) FROM guest WHERE id = $2))`,
    [r.scope.organisationId, anna],
  );
  await owner.query(
    `INSERT INTO guest (organisation_id, name, email, last_activity_at)
     VALUES ($1, 'Kees Klaas', 'kees@example.test', '2025-01-01T00:00:00Z')`,
    [r.scope.organisationId],
  );
  return { r, anna };
}

/** Analysed with the AI off, mapped by hand without a single value mapping: the first dry run. */
async function ready(r: Restaurant, file = FILE, mappings = MAPPINGS): Promise<ImportJob> {
  const job = await requestAnalysis(r, await uploaded(r, 'zenchef-guests.csv', Buffer.from(file, 'utf8')));
  await runAnalysis({ ...deps(), ai: null }, r, job.id);
  const mapped = await saveMapping(r, await getJob(r, job.id), { mappings, valueMappings: [] });
  const requested = await requestDryRun(r, mapped);
  expect(await runDryRun(deps(), r, requested.id)).toBe('validated');
  return getJob(r, requested.id);
}

async function committed(r: Restaurant, file = FILE, mappings = MAPPINGS): Promise<ImportJob> {
  const job = await ready(r, file, mappings);
  await requestCommit(r, job);
  expect(await commits.runCommit(r.scope, job.id)).toBe('committed');
  return job;
}

async function profiles(r: Restaurant) {
  const { rows } = await owner.query<{
    name: string;
    email: string | null;
    phone: string | null;
    salutation: string | null;
    first_name: string | null;
    last_name: string | null;
    company_name: string | null;
    tags: string[];
    last_activity_at: Date;
    archived: boolean;
  }>(
    `SELECT name, email, phone, salutation, first_name, last_name, company_name, tags, last_activity_at,
            archived_at IS NOT NULL AS archived
     FROM guest WHERE organisation_id = $1 ORDER BY name`,
    [r.scope.organisationId],
  );
  return rows.map((row) => ({ ...row, last_activity_at: row.last_activity_at.toISOString() }));
}

async function smsEvents(r: Restaurant) {
  const { rows } = await owner.query<{
    name: string;
    kind: string;
    granted: boolean;
    source: string;
    occurred_at: Date;
  }>(
    `SELECT g.name, c.kind, c.granted, c.source, c.occurred_at FROM consent_event c JOIN guest g ON g.id = c.guest_id
     WHERE c.organisation_id = $1 AND c.kind IN ('sms', 'marketing_sms') ORDER BY g.name, c.occurred_at`,
    [r.scope.organisationId],
  );
  return rows.map((row) => ({ ...row, occurred_at: row.occurred_at.toISOString() }));
}

const ANNA_OPT_OUT = {
  name: 'Anna de Vries',
  kind: 'sms',
  granted: false,
  source: 'guest',
  occurred_at: '2025-05-01T10:00:00.000Z',
};
const profile = (fields: Record<string, unknown>) => ({
  email: null,
  phone: null,
  salutation: null,
  first_name: null,
  last_name: null,
  company_name: null,
  tags: [],
  last_activity_at: NOW,
  archived: false,
  ...fields,
});

describe('guest fields of a Zenchef guest export (DR-189)', () => {
  it('the first dry run knows every salutation and guest status, and leaves shared professional emails out', async () => {
    const { r } = await withAnna();
    const job = await ready(r);
    // Mr, Mrs, Ms, Normal, Excellent, Very good and Issue: no value mapping, no AI, nothing unmapped.
    expect(job.preview?.unmappedValues).toEqual([]);
    expect(job.preview?.invalid).toBe(0);
    // Bram, Carla, Fleur, Gijs, Hanna, Ivo and Jan; Anna exists. Only Bram's last activity is past retention.
    expect(job.preview?.guests).toMatchObject({
      new: 7,
      existing: 1,
      updated: 1,
      possibleDuplicates: 1,
      beyondRetention: 1,
    });
    // Fleur, Gijs (in the file) and Ivo (Kees's) are imported without their professional email.
    expect(job.preview?.notices).toEqual([
      // Anna keeps her own last name and last activity: the file's do not reach her.
      { field: 'guest.lastName', code: 'not_filled', count: 1 },
      { field: 'guest.lastActivityAt', code: 'not_filled', count: 1 },
      { field: 'guest.emailAlt', code: 'shared_value', count: 3 },
    ]);
  });

  it('commits profile fields, tags and the last activity; fills an existing profile only where empty', async () => {
    const { r, anna } = await withAnna();
    await committed(r);

    expect(await profiles(r)).toEqual([
      profile({
        name: 'Anna de Vries',
        email: 'anna@example.test',
        salutation: 'mrs',
        first_name: 'Anna',
        // Her own last name stays; her last activity is not taken from the file.
        last_name: 'Bestaand',
        tags: ['Issue'],
        last_activity_at: '2025-01-01T00:00:00.000Z',
      }),
      profile({
        name: 'Bram Bakker',
        email: 'bram@example.test',
        phone: '+31612340001',
        salutation: 'mr',
        first_name: 'Bram',
        last_name: 'Bakker',
        tags: ['Excellent'],
        // 2020-03-01 10:00 in Amsterdam (winter).
        last_activity_at: '2020-03-01T09:00:00.000Z',
      }),
      profile({
        name: 'Carla Claes',
        email: 'carla@example.test',
        salutation: 'mrs',
        first_name: 'Carla',
        last_name: 'Claes',
        company_name: 'Claes BV',
        tags: ['Very good'],
        last_activity_at: '2026-05-01T10:00:00.000Z',
      }),
      // Normal gives no tag; a last activity in the future is the import moment; the shared email is left out.
      profile({ name: 'Fleur Faber', phone: '+31612340002', first_name: 'Fleur', last_name: 'Faber' }),
      profile({ name: 'Gijs Groen', phone: '+31612340003', first_name: 'Gijs', last_name: 'Groen' }),
      profile({
        name: 'Hanna Hof',
        email: 'hanna@example.test',
        phone: '+31612340004',
        salutation: 'mrs',
        first_name: 'Hanna',
        last_name: 'Hof',
      }),
      // Ivo is not matched to Kees through Kees's email: his own profile, without that email.
      profile({ name: 'Ivo Ivens', phone: '+31612340005', first_name: 'Ivo', last_name: 'Ivens' }),
      profile({
        name: 'Jan Jansen',
        email: 'jan.work@example.test',
        phone: '+31201234567',
        first_name: 'Jan',
        last_name: 'Jansen',
      }),
      profile({ name: 'Kees Klaas', email: 'kees@example.test', last_activity_at: '2025-01-01T00:00:00.000Z' }),
    ]);

    // No consent column is mapped: no consent event; Anna's opt-out stays as it was.
    expect(await smsEvents(r)).toEqual([ANNA_OPT_OUT]);
    const { rows: audits } = await owner.query(
      `SELECT 1 FROM audit_event WHERE organisation_id = $1 AND action = 'guest.consent_granted'`,
      [r.scope.organisationId],
    );
    expect(audits).toHaveLength(0);

    // The fill of Anna's profile is audited by field name.
    const { rows: filled } = await owner.query<{ after: { fields: string[] } }>(
      `SELECT after_json AS after FROM audit_event WHERE entity_id = $1 AND action = 'guest.updated'`,
      [anna],
    );
    expect(filled.map((row) => row.after.fields)).toEqual([['salutation', 'first_name', 'tags']]);
  });

  it('the rollback reverts what was filled on the existing profile and archives the created ones', async () => {
    const { r } = await withAnna();
    const job = await committed(r);
    const done = await getJob(r, job.id);
    expect((await sendRollback(r, done, 'Wrong file')).status).toBe(202);
    expect(await commits.runRollback(r.scope, job.id)).toBe('rolled_back');

    const after = await profiles(r);
    expect(after.find((p) => p.name === 'Anna de Vries')).toMatchObject({
      salutation: null,
      first_name: null,
      last_name: 'Bestaand',
      tags: [],
      archived: false,
    });
    expect(after.filter((p) => p.archived).map((p) => p.name)).toEqual([
      'Bram Bakker',
      'Carla Claes',
      'Fleur Faber',
      'Gijs Groen',
      'Hanna Hof',
      'Ivo Ivens',
      'Jan Jansen',
    ]);
    // The rollback leaves consent events alone.
    expect(await smsEvents(r)).toEqual([ANNA_OPT_OUT]);
  });
});
