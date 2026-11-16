import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbmate, startTestDatabase, withServerLock, type TestDatabase } from '../support/test-database';

// Block B22b: the notifications migration only adds (expand; MIGRATION-STANDARD).
// Up: existing locations get SMS off and the default message settings,
// existing waitlist entries the Dutch language and no e-mail. Down removes the
// new tables and columns and leaves the rows that were there before.

const NOTIFICATIONS = '20261122090000_notifications.sql';
const MIGRATIONS = readdirSync(resolve(__dirname, '../../../../db/migrations')).filter((f) => f.endsWith('.sql'));
const LATER = MIGRATIONS.filter((f) => f > NOTIFICATIONS).length;
const back = (url: string, steps: number) => {
  for (let step = 0; step < steps; step++) dbmate(url, 'rollback');
};

let db: TestDatabase;
let client: Client;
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

const exists = async (table: string) =>
  (await client.query<{ t: string | null }>('SELECT to_regclass($1)::text AS t', [table])).rows[0]!.t !== null;

describe('the notifications migration (block B22b)', () => {
  it('exists; the migrations after it are stepped back first, so this test steps it alone', () => {
    expect(MIGRATIONS).toContain(NOTIFICATIONS);
  });

  it('up: existing locations get SMS off and the default message settings; waitlist entries Dutch, no e-mail', async () => {
    await withServerLock(async () => {
      back(db.migrationUrl, LATER + 1);
      const organisation = (
        await client.query<{ id: string }>(
          `INSERT INTO organisation (name, slug, country, onboarding_channel) VALUES ('Mig', 'org-mig-n', 'NL', 'admin') RETURNING id`,
        )
      ).rows[0]!.id;
      location = (
        await client.query<{ id: string }>(
          `INSERT INTO location (organisation_id, name, slug, public_slug, timezone, town, country)
           VALUES ($1, 'Plain', 'plain', 'pub-mig-n', 'Europe/Amsterdam', 'Town', 'NL') RETURNING id`,
          [organisation],
        )
      ).rows[0]!.id;
      await client.query('INSERT INTO location_reservation_settings (organisation_id, location_id) VALUES ($1, $2)', [
        organisation,
        location,
      ]);
      await client.query(
        `INSERT INTO waitlist_entry (organisation_id, location_id, business_date, name, phone, party_size, quoted_minutes)
         VALUES ($1, $2, '2026-09-24', 'Wachter', '+31612345678', 2, 15)`,
        [organisation, location],
      );
      dbmate(db.migrationUrl, 'up');
    });
    expect((await client.query('SELECT sms_enabled FROM location WHERE id = $1', [location])).rows[0]).toEqual({
      sms_enabled: false,
    });
    expect(
      (
        await client.query(
          `SELECT reminder_enabled, reminder_min_days, cancellation_email_enabled, waitlist_offer_email_enabled
           FROM location_reservation_settings WHERE location_id = $1`,
          [location],
        )
      ).rows[0],
    ).toEqual({
      reminder_enabled: true,
      reminder_min_days: 2,
      cancellation_email_enabled: true,
      waitlist_offer_email_enabled: true,
    });
    expect(
      (await client.query('SELECT email, language FROM waitlist_entry WHERE location_id = $1', [location])).rows,
    ).toEqual([{ email: null, language: 'nl' }]);
    for (const table of ['notification', 'notification_template', 'reservation_manage_token']) {
      expect(await exists(table), table).toBe(true);
    }
  }, 60_000);

  it('down: the new tables and columns go; the rows that were there stay', async () => {
    await withServerLock(async () => {
      back(db.migrationUrl, LATER + 1);
    });
    for (const table of ['notification', 'notification_template', 'reservation_manage_token']) {
      expect(await exists(table), table).toBe(false);
    }
    const columns = await client.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE (table_name = 'location' AND column_name = 'sms_enabled')
          OR (table_name = 'waitlist_entry' AND column_name IN ('email', 'language'))
          OR (table_name = 'location_reservation_settings' AND column_name LIKE 'reminder%')`,
    );
    expect(columns.rows).toEqual([]);
    expect((await client.query('SELECT name FROM waitlist_entry WHERE location_id = $1', [location])).rows).toEqual([
      { name: 'Wachter' },
    ]);
    await withServerLock(async () => {
      dbmate(db.migrationUrl, 'up');
    });
  }, 60_000);
});
