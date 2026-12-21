import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbmate, startTestDatabase, withServerLock, type TestDatabase } from '../support/test-database';

// ZC item 14 (Codex): the CHECK on service.online_closed_times validates every
// element on its own, so one element holding "19:00,19:15" (which the booking
// filter would never match) is refused; and the down step removes the column.

const MIGRATION = '20270106400000_service_online_closed_times.sql';
const MIGRATIONS = readdirSync(resolve(__dirname, '../../../../db/migrations')).filter((f) => f.endsWith('.sql'));
/** Migrations after this one: stepped back first and re-applied with it. */
const LATER = MIGRATIONS.filter((f) => f > MIGRATION).length;

let db: TestDatabase;
let client: Client;
let organisation: string;
let location: string;
let n = 0;

beforeAll(async () => {
  db = await startTestDatabase();
  client = new Client({ connectionString: db.migrationUrl });
  await client.connect();
  organisation = (
    await client.query<{ id: string }>(
      `INSERT INTO organisation (name, slug, country, onboarding_channel) VALUES ('Mig', 'org-mig-zc14', 'NL', 'admin') RETURNING id`,
    )
  ).rows[0]!.id;
  location = (
    await client.query<{ id: string }>(
      `INSERT INTO location (organisation_id, name, slug, public_slug, timezone, town, country)
       VALUES ($1, 'Loc', 'loc-zc14', 'pub-mig-zc14', 'Europe/Amsterdam', 'Town', 'NL') RETURNING id`,
      [organisation],
    )
  ).rows[0]!.id;
}, 180_000);

afterAll(async () => {
  await client?.end();
  await db?.stop();
});

const insert = (times: unknown) =>
  client.query(
    `INSERT INTO service (organisation_id, location_id, weekday, name, start_time, end_time, online_closed_times)
     VALUES ($1, $2, 2, $3, '17:00', '22:00', $4::text[])`,
    [organisation, location, `Diner ${++n}`, times],
  );

const column = async () =>
  (
    await client.query(
      `SELECT 1 FROM information_schema.columns WHERE table_name = 'service' AND column_name = 'online_closed_times'`,
    )
  ).rowCount;

describe('service.online_closed_times (ZC item 14)', () => {
  it('exists', () => {
    expect(MIGRATIONS).toContain(MIGRATION);
  });

  it('accepts HH:MM times and an empty list', async () => {
    await expect(insert([])).resolves.toBeDefined();
    await expect(insert(['00:00', '19:00', '23:45'])).resolves.toBeDefined();
  });

  it.each([
    ['one element holding two times', ['19:00,19:15']],
    ['two times split across elements', ['19:00,1', '9:15']],
    ['an hour without its leading zero', ['7:00']],
    ['an hour past 23', ['24:00']],
    ['a time with a space', [' 19:00']],
    ['an empty element', ['']],
    ['a missing element', ['19:00', null]],
    ['a nested array', [['19:00'], ['19:15']]],
  ])('refuses %s', async (_name, times) => {
    await expect(insert(times)).rejects.toThrow(/service_online_closed_times_check/);
  });

  it('refuses more than 96 times', async () => {
    const quarters = Array.from(
      { length: 96 },
      (_, i) => `${String(Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`,
    );
    await expect(insert(quarters)).resolves.toBeDefined();
    await expect(insert([...quarters, '23:59'])).rejects.toThrow(/service_online_closed_times_check/);
  });

  it('down drops the column and its CHECK; up adds them again', async () => {
    await withServerLock(async () => {
      for (let step = 0; step < LATER + 1; step++) dbmate(db.migrationUrl, 'rollback');
      expect(await column()).toBe(0);
      dbmate(db.migrationUrl, 'up');
    });
    expect(await column()).toBe(1);
    await expect(insert(['19:00,19:15'])).rejects.toThrow(/service_online_closed_times_check/);
  });
});
