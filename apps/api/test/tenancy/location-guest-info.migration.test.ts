import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbmate, startTestDatabase, withServerLock, type TestDatabase } from '../support/test-database';

// DR-191: the location settings added for a restaurant that switches systems
// are expand-only; each migration steps down with data in place and applies
// again (MIGRATION-STANDARD: every migration up and down).

const MIGRATIONS = readdirSync(resolve(__dirname, '../../../../db/migrations')).filter((f) => f.endsWith('.sql'));
const HIDE_PHONE = '20270103000000_location_hide_phone.sql';
/** How many migrations to step back so that `name` is the last one undone. */
const stepsTo = (name: string) => MIGRATIONS.filter((f) => f >= name).length;
const back = (url: string, steps: number) => {
  for (let step = 0; step < steps; step++) dbmate(url, 'rollback');
};

let db: TestDatabase;
let client: Client;
let location: string;

const columns = async (table: string) =>
  (
    await client.query<{ column_name: string }>(
      'SELECT column_name FROM information_schema.columns WHERE table_name = $1',
      [table],
    )
  ).rows.map((row) => row.column_name);

beforeAll(async () => {
  db = await startTestDatabase();
  client = new Client({ connectionString: db.migrationUrl });
  await client.connect();
  const organisation = (
    await client.query<{ id: string }>(
      `INSERT INTO organisation (name, slug, country, onboarding_channel) VALUES ('Mig', 'org-locset', 'NL', 'admin') RETURNING id`,
    )
  ).rows[0]!.id;
  location = (
    await client.query<{ id: string }>(
      `INSERT INTO location (organisation_id, name, slug, public_slug, timezone, town, country, phone)
       VALUES ($1, 'Zaak', 'zaak', 'pub-locset', 'Europe/Amsterdam', 'Town', 'NL', '020 555 0199') RETURNING id`,
      [organisation],
    )
  ).rows[0]!.id;
}, 180_000);

afterAll(async () => {
  await client?.end();
  await db?.stop();
});

describe('DR-191 migrations', () => {
  it('(1) hide the phone: an existing location shows its number; down drops the switch and keeps the number', async () => {
    expect(MIGRATIONS).toContain(HIDE_PHONE);
    const before = await client.query<{ hide: boolean }>(
      'SELECT hide_phone_in_guest_messages AS hide FROM location WHERE id = $1',
      [location],
    );
    expect(before.rows).toEqual([{ hide: false }]);
    await client.query('UPDATE location SET hide_phone_in_guest_messages = true WHERE id = $1', [location]);
    await withServerLock(async () => {
      back(db.migrationUrl, stepsTo(HIDE_PHONE));
    });
    expect(await columns('location')).not.toContain('hide_phone_in_guest_messages');
    const kept = await client.query<{ phone: string }>('SELECT phone FROM location WHERE id = $1', [location]);
    expect(kept.rows).toEqual([{ phone: '020 555 0199' }]);
    await withServerLock(async () => {
      dbmate(db.migrationUrl, 'up');
    });
    expect(await columns('location')).toContain('hide_phone_in_guest_messages');
  }, 120_000);
});
