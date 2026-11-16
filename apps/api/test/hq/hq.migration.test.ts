import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbmate, startTestDatabase, withServerLock, type TestDatabase } from '../support/test-database';

// Block B22c: the HQ migration only adds (expand; MIGRATION-STANDARD).
// Up: existing organisations suggest their other locations, existing
// locations are suggested, and audit rows written before it carry no actor
// scope. Down removes the columns and functions and keeps the rows.

const HQ = '20261123090000_hq.sql';
const MIGRATIONS = readdirSync(resolve(__dirname, '../../../../db/migrations')).filter((f) => f.endsWith('.sql'));
const LATER = MIGRATIONS.filter((f) => f > HQ).length;
const back = (url: string, steps: number) => {
  for (let step = 0; step < steps; step++) dbmate(url, 'rollback');
};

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

const functions = async () =>
  (
    await client.query<{ proname: string }>(
      `SELECT proname FROM pg_proc WHERE proname IN ('app_actor_scope', 'app_public_siblings') ORDER BY proname`,
    )
  ).rows.map((r) => r.proname);

describe('the HQ migration (block B22c)', () => {
  it('exists; the migrations after it are stepped back first, so this test steps it alone', () => {
    expect(MIGRATIONS).toContain(HQ);
  });

  it('up: existing organisations and locations are on; earlier audit rows carry no scope', async () => {
    await withServerLock(async () => {
      back(db.migrationUrl, LATER + 1);
      organisation = (
        await client.query<{ id: string }>(
          `INSERT INTO organisation (name, slug, country, onboarding_channel) VALUES ('Mig', 'org-mig-hq', 'NL', 'admin') RETURNING id`,
        )
      ).rows[0]!.id;
      location = (
        await client.query<{ id: string }>(
          `INSERT INTO location (organisation_id, name, slug, public_slug, timezone, town, country)
           VALUES ($1, 'Plain', 'plain', 'pub-mig-hq', 'Europe/Amsterdam', 'Town', 'NL') RETURNING id`,
          [organisation],
        )
      ).rows[0]!.id;
      await client.query('INSERT INTO organisation_settings (organisation_id) VALUES ($1)', [organisation]);
      dbmate(db.migrationUrl, 'up');
    });
    expect(
      (
        await client.query('SELECT sibling_links_enabled FROM organisation_settings WHERE organisation_id = $1', [
          organisation,
        ])
      ).rows,
    ).toEqual([{ sibling_links_enabled: true }]);
    expect((await client.query('SELECT sibling_shown FROM location WHERE id = $1', [location])).rows).toEqual([
      { sibling_shown: true },
    ]);
    expect(
      (await client.query<{ n: number }>('SELECT count(*)::int AS n FROM audit_event WHERE actor_scope IS NOT NULL'))
        .rows[0]!.n,
    ).toBe(0);
    expect(await functions()).toEqual(['app_actor_scope', 'app_public_siblings']);
    // A location alone in its organisation suggests nothing.
    expect((await client.query('SELECT * FROM app_public_siblings($1)', [location])).rows).toEqual([]);
  }, 60_000);

  it('down: the columns and functions go; the rows stay', async () => {
    await withServerLock(async () => {
      back(db.migrationUrl, LATER + 1);
    });
    const columns = await client.query(
      `SELECT column_name FROM information_schema.columns
       WHERE (table_name = 'audit_event' AND column_name = 'actor_scope')
          OR (table_name = 'organisation_settings' AND column_name = 'sibling_links_enabled')
          OR (table_name = 'location' AND column_name = 'sibling_shown')`,
    );
    expect(columns.rows).toEqual([]);
    expect(await functions()).toEqual([]);
    expect((await client.query('SELECT name FROM location WHERE id = $1', [location])).rows).toEqual([
      { name: 'Plain' },
    ]);
    await withServerLock(async () => {
      dbmate(db.migrationUrl, 'up');
    });
  }, 60_000);
});
