import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbmate, startTestDatabase, withServerLock, type TestDatabase } from '../support/test-database';

// Block B22a: the settings migration moves data both ways (expand and
// migrate; MIGRATION-STANDARD). Up: a location value equal to the former
// fixed default becomes "from HQ" (null), which answers the same; any other
// value stays as the location's override; every location gets the default
// phases. Down: a location following HQ gets HQ's current value back as a
// fixed value, so nothing a guest sees changes in either direction.

const SETTINGS = '20261121090000_settings.sql';
const MIGRATIONS = readdirSync(resolve(__dirname, '../../../../db/migrations')).filter((f) => f.endsWith('.sql'));
/** Migrations after this one (block B22b onwards): stepped back first and re-applied with it. */
const LATER = MIGRATIONS.filter((f) => f > SETTINGS).length;
const back = (url: string, steps: number) => {
  for (let step = 0; step < steps; step++) dbmate(url, 'rollback');
};

let db: TestDatabase;
let client: Client;
let organisation: string;
const locations: Record<'plain' | 'custom', string> = { plain: '', custom: '' };

beforeAll(async () => {
  db = await startTestDatabase();
  client = new Client({ connectionString: db.migrationUrl });
  await client.connect();
}, 180_000);

afterAll(async () => {
  await client?.end();
  await db?.stop();
});

const row = async (location: string) =>
  (
    await client.query<{ lead_minutes: number | null; horizon_days: number | null; cancel_hours: number | null }>(
      'SELECT lead_minutes, horizon_days, cancel_hours FROM location_reservation_settings WHERE location_id = $1',
      [location],
    )
  ).rows[0]!;

describe('the settings migration (block B22a)', () => {
  it('exists; the migrations after it are stepped back first, so this test steps it alone', () => {
    expect(MIGRATIONS).toContain(SETTINGS);
  });

  it('up: former defaults become "from HQ", other values stay; every location gets the default phases', async () => {
    await withServerLock(async () => {
      back(db.migrationUrl, LATER + 1);
      organisation = (
        await client.query<{ id: string }>(
          `INSERT INTO organisation (name, slug, country, onboarding_channel) VALUES ('Mig', 'org-mig', 'NL', 'admin') RETURNING id`,
        )
      ).rows[0]!.id;
      for (const key of ['plain', 'custom'] as const) {
        locations[key] = (
          await client.query<{ id: string }>(
            `INSERT INTO location (organisation_id, name, slug, public_slug, timezone, town, country)
             VALUES ($1, $2, $2, $3, 'Europe/Amsterdam', 'Town', 'NL') RETURNING id`,
            [organisation, key, `pub-mig-${key}`],
          )
        ).rows[0]!.id;
      }
      await client.query(
        `INSERT INTO location_reservation_settings (organisation_id, location_id, lead_minutes, horizon_days, cancel_hours)
         VALUES ($1, $2, 60, 90, 24), ($1, $3, 45, 30, 24)`,
        [organisation, locations.plain, locations.custom],
      );
      dbmate(db.migrationUrl, 'up');
    });
    expect(await row(locations.plain)).toEqual({ lead_minutes: null, horizon_days: null, cancel_hours: null });
    expect(await row(locations.custom)).toEqual({ lead_minutes: 45, horizon_days: 30, cancel_hours: null });
    const phases = await client.query<{ location_id: string; n: number }>(
      'SELECT location_id, count(*)::int AS n FROM reservation_phase WHERE organisation_id = $1 GROUP BY location_id',
      [organisation],
    );
    expect(phases.rows.map((r) => r.n)).toEqual([14, 14]);
  }, 60_000);

  it('down: a location following HQ keeps HQ’s current value as its own; overrides stay', async () => {
    await client.query(
      'INSERT INTO organisation_settings (organisation_id, lead_minutes, horizon_days) VALUES ($1, 120, 60)',
      [organisation],
    );
    await withServerLock(async () => {
      back(db.migrationUrl, LATER + 1);
    });
    expect(await row(locations.plain)).toEqual({ lead_minutes: 120, horizon_days: 60, cancel_hours: 24 });
    expect(await row(locations.custom)).toEqual({ lead_minutes: 45, horizon_days: 30, cancel_hours: 24 });
    await withServerLock(async () => {
      dbmate(db.migrationUrl, 'up');
    });
  }, 60_000);
});
