import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbmate, startTestDatabase, withServerLock, type TestDatabase } from '../support/test-database';

// ZC item 4: reminder_min_days may be 0 ("always": only the hours window counts).
// Up: the CHECK allows 0, 1, 2, 3 and 7 and is validated. Down: a location on 0
// goes back to 1 (the nearest rule that existed), then the CHECK is 1, 2, 3, 7 again.

const MIGRATION = '20270105400100_reminder_min_days_zero.sql';
const MIGRATIONS = readdirSync(resolve(__dirname, '../../../../db/migrations')).filter((f) => f.endsWith('.sql'));
const LATER = MIGRATIONS.filter((f) => f > MIGRATION).length;
const back = (url: string, steps: number) => {
  for (let step = 0; step < steps; step++) dbmate(url, 'rollback');
};
const CHECK = 'location_reservation_settings_reminder_days_check';

let db: TestDatabase;
let client: Client;
let organisation: string;
let location: string;

beforeAll(async () => {
  db = await startTestDatabase();
  client = new Client({ connectionString: db.migrationUrl });
  await client.connect();
}, 180_000);

afterAll(async () => {
  await client?.end();
  await db?.stop();
});

const constraint = async () =>
  (
    await client.query<{ def: string; validated: boolean }>(
      `SELECT pg_get_constraintdef(oid) AS def, convalidated AS validated FROM pg_constraint WHERE conname = $1`,
      [CHECK],
    )
  ).rows;
const minDays = async () =>
  (
    await client.query<{ reminder_min_days: number }>(
      'SELECT reminder_min_days FROM location_reservation_settings WHERE location_id = $1',
      [location],
    )
  ).rows[0]!.reminder_min_days;
const setMinDays = (n: number) =>
  client.query('UPDATE location_reservation_settings SET reminder_min_days = $1 WHERE location_id = $2', [n, location]);

describe('the reminder_min_days 0 migration (ZC item 4)', () => {
  it('exists', () => {
    expect(MIGRATIONS).toContain(MIGRATION);
  });

  it('up: 0 is allowed next to 1, 2, 3 and 7; the CHECK is validated; 5 is still refused', async () => {
    await withServerLock(async () => {
      back(db.migrationUrl, LATER);
    });
    organisation = (
      await client.query<{ id: string }>(
        `INSERT INTO organisation (name, slug, country, onboarding_channel) VALUES ('Mig', 'org-mig-rmd', 'NL', 'admin') RETURNING id`,
      )
    ).rows[0]!.id;
    location = (
      await client.query<{ id: string }>(
        `INSERT INTO location (organisation_id, name, slug, public_slug, timezone, town, country)
         VALUES ($1, 'Plain', 'plain', 'pub-mig-rmd', 'Europe/Amsterdam', 'Town', 'NL') RETURNING id`,
        [organisation],
      )
    ).rows[0]!.id;
    await client.query('INSERT INTO location_reservation_settings (organisation_id, location_id) VALUES ($1, $2)', [
      organisation,
      location,
    ]);
    expect(await minDays()).toBe(2);
    await setMinDays(0);
    expect(await minDays()).toBe(0);
    await expect(setMinDays(5)).rejects.toMatchObject({ code: '23514', constraint: CHECK });
    const [check] = await constraint();
    expect(check).toMatchObject({ validated: true });
    expect(check!.def).toMatch(/\b0\b/);
  }, 60_000);

  it('down: a location on 0 goes back to 1 and 0 is refused again; up again allows 0', async () => {
    await withServerLock(async () => {
      back(db.migrationUrl, 1);
    });
    expect(await minDays()).toBe(1);
    await expect(setMinDays(0)).rejects.toMatchObject({ code: '23514', constraint: CHECK });
    const [check] = await constraint();
    expect(check).toMatchObject({ validated: true });
    expect(check!.def).not.toMatch(/\b0\b/);
    await withServerLock(async () => {
      dbmate(db.migrationUrl, 'up');
    });
    await setMinDays(0);
    expect(await minDays()).toBe(0);
  }, 60_000);
});
