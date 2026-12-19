import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbmate, startTestDatabase, withServerLock, type TestDatabase } from '../support/test-database';

// DR-191: the location settings added for a restaurant that switches systems
// are expand-only; each migration steps down with data in place and applies
// again (MIGRATION-STANDARD: every migration up and down).

const MIGRATIONS = readdirSync(resolve(__dirname, '../../../../db/migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort();
const HIDE_PHONE = '20270103000000_location_hide_phone.sql';
const OPENING_HOURS = '20270103010000_location_opening_hours.sql';
const SERVICE_ZONE = '20270103020000_service_zone.sql';
const ZONE_BOOKING_MODE = '20270103030000_zone_booking_mode.sql';
const TYPE_PERIOD = '20270103040000_reservation_type_period_visibility.sql';
const TRANSFERRED = '20270103050000_reservation_transferred.sql';
const MERGED_INTO_INDEX = '20270103060000_guest_merged_into_index.sql';
/** This test's newest migration: the checks below see the schema as it stands right after it. */
const NEWEST = [HIDE_PHONE, OPENING_HOURS, SERVICE_ZONE, ZONE_BOOKING_MODE, TYPE_PERIOD, TRANSFERRED, MERGED_INTO_INDEX]
  .sort()
  .at(-1)!;
// Migrations added after this test's own (any branch, in any merge order) step down first and
// again after every `up`, as in the other migration tests: each down step tested here is our own.
const LATER = MIGRATIONS.filter((f) => f > NEWEST).length;
/** How many migrations to step back (later ones already down) so that `name` is the last one undone. */
const stepsTo = (name: string) => MIGRATIONS.filter((f) => f >= name && f <= NEWEST).length;
const back = (url: string, steps: number) => {
  for (let step = 0; step < steps; step++) dbmate(url, 'rollback');
};
/** Applies every migration again, then steps the later ones back down. */
const up = (url: string) => {
  dbmate(url, 'up');
  back(url, LATER);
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
  await withServerLock(async () => {
    back(db.migrationUrl, LATER);
  });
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
      up(db.migrationUrl);
    });
    expect(await columns('location')).toContain('hide_phone_in_guest_messages');
  }, 120_000);

  it('(2) opening hours: the table checks its rows; down drops it with rows in place, up brings it back', async () => {
    expect(MIGRATIONS).toContain(OPENING_HOURS);
    const organisation = (
      await client.query<{ id: string }>('SELECT organisation_id AS id FROM location WHERE id = $1', [location])
    ).rows[0]!.id;
    const insert = (weekday: number, opens: string, closes: string, nextDay: boolean) =>
      client.query(
        `INSERT INTO location_opening_hours (organisation_id, location_id, weekday, opens, closes, closes_next_day)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [organisation, location, weekday, opens, closes, nextDay],
      );
    await insert(5, '18:00', '23:00', false);
    // A second block on the same day, past midnight (separate night events).
    await insert(5, '23:00', '03:00', true);
    await expect(insert(1, '22:00', '02:00', false)).rejects.toThrow(/location_opening_hours/);
    await expect(insert(8, '12:00', '13:00', false)).rejects.toThrow(/location_opening_hours/);
    await expect(insert(1, '12:00:30', '13:00', false)).rejects.toThrow(/location_opening_hours/);
    await withServerLock(async () => {
      back(db.migrationUrl, stepsTo(OPENING_HOURS));
    });
    expect(await columns('location_opening_hours')).toEqual([]);
    const kept = await client.query<{ n: number }>('SELECT count(*)::int AS n FROM location WHERE id = $1', [location]);
    expect(kept.rows).toEqual([{ n: 1 }]);
    await withServerLock(async () => {
      up(db.migrationUrl);
    });
    expect(await columns('location_opening_hours')).toContain('closes_next_day');
  }, 120_000);

  it('(A) service zones: a link is kept while its zone is archived; down drops the links, the zone and service stay', async () => {
    expect(MIGRATIONS).toContain(SERVICE_ZONE);
    const organisation = (
      await client.query<{ id: string }>('SELECT organisation_id AS id FROM location WHERE id = $1', [location])
    ).rows[0]!.id;
    const zone = (
      await client.query<{ id: string }>(
        `INSERT INTO zone (organisation_id, location_id, name) VALUES ($1, $2, 'Serre') RETURNING id`,
        [organisation, location],
      )
    ).rows[0]!.id;
    const service = (
      await client.query<{ id: string }>(
        `INSERT INTO service (organisation_id, location_id, weekday, name, start_time, end_time)
         VALUES ($1, $2, 3, 'Diner', '17:00', '22:00') RETURNING id`,
        [organisation, location],
      )
    ).rows[0]!.id;
    await client.query(
      'INSERT INTO service_zone (organisation_id, location_id, service_id, zone_id) VALUES ($1, $2, $3, $4)',
      [organisation, location, service, zone],
    );
    await client.query('UPDATE zone SET archived_at = now() WHERE id = $1', [zone]);
    // A zone is archived, never deleted: the link holds it.
    await expect(client.query('DELETE FROM zone WHERE id = $1', [zone])).rejects.toThrow(/service_zone/);
    await withServerLock(async () => {
      back(db.migrationUrl, stepsTo(SERVICE_ZONE));
    });
    expect(await columns('service_zone')).toEqual([]);
    const kept = await client.query<{ n: number }>(
      'SELECT (SELECT count(*) FROM zone WHERE id = $1) + (SELECT count(*) FROM service WHERE id = $2) AS n',
      [zone, service],
    );
    expect(Number(kept.rows[0]!.n)).toBe(2);
    await withServerLock(async () => {
      up(db.migrationUrl);
    });
    expect(await columns('service_zone')).toContain('zone_id');
  }, 120_000);
  it('(B) zone booking mode: existing zones stay instant, only instant or request; down drops the column', async () => {
    expect(MIGRATIONS).toContain(ZONE_BOOKING_MODE);
    const organisation = (
      await client.query<{ id: string }>('SELECT organisation_id AS id FROM location WHERE id = $1', [location])
    ).rows[0]!.id;
    const zone = (
      await client.query<{ id: string; mode: string }>(
        `INSERT INTO zone (organisation_id, location_id, name) VALUES ($1, $2, 'Besloten zaal')
         RETURNING id, booking_mode AS mode`,
        [organisation, location],
      )
    ).rows[0]!;
    expect(zone.mode).toBe('instant');
    await client.query(`UPDATE zone SET booking_mode = 'request' WHERE id = $1`, [zone.id]);
    await expect(client.query(`UPDATE zone SET booking_mode = 'maybe' WHERE id = $1`, [zone.id])).rejects.toThrow(
      /zone_booking_mode_check/,
    );
    await withServerLock(async () => {
      back(db.migrationUrl, stepsTo(ZONE_BOOKING_MODE));
    });
    expect(await columns('zone')).not.toContain('booking_mode');
    await withServerLock(async () => {
      up(db.migrationUrl);
    });
    const after = await client.query<{ mode: string }>('SELECT booking_mode AS mode FROM zone WHERE id = $1', [
      zone.id,
    ]);
    expect(after.rows[0]!.mode).toBe('instant');
  }, 120_000);
  it('(K) type period and visibility: existing types stay public and unlimited; checks hold; down drops both', async () => {
    expect(MIGRATIONS).toContain(TYPE_PERIOD);
    const organisation = (
      await client.query<{ id: string }>('SELECT organisation_id AS id FROM location WHERE id = $1', [location])
    ).rows[0]!.id;
    const type = (
      await client.query<{ id: string; visibility: string; from: string | null; until: string | null }>(
        `INSERT INTO reservation_type (organisation_id, location_id, name, colour, position)
         VALUES ($1, $2, 'Kerstdiner', '#A8761F', 0)
         RETURNING id, visibility, valid_from AS from, valid_until AS until`,
        [organisation, location],
      )
    ).rows[0]!;
    expect(type).toMatchObject({ visibility: 'public', from: null, until: null });
    await client.query(
      `UPDATE reservation_type SET valid_from = '2026-12-25', valid_until = '2026-12-26', visibility = 'staff' WHERE id = $1`,
      [type.id],
    );
    await expect(
      client.query(`UPDATE reservation_type SET valid_from = '2026-12-27' WHERE id = $1`, [type.id]),
    ).rejects.toThrow(/reservation_type_period_check/);
    await expect(
      client.query(`UPDATE reservation_type SET visibility = 'private_link' WHERE id = $1`, [type.id]),
    ).rejects.toThrow(/reservation_type_visibility_check/);
    await withServerLock(async () => {
      back(db.migrationUrl, stepsTo(TYPE_PERIOD));
    });
    const down = await columns('reservation_type');
    expect(down).not.toContain('valid_from');
    expect(down).not.toContain('valid_until');
    expect(down).not.toContain('visibility');
    await withServerLock(async () => {
      up(db.migrationUrl);
    });
    const after = await client.query<{ visibility: string; from: string | null }>(
      'SELECT visibility, valid_from AS from FROM reservation_type WHERE id = $1',
      [type.id],
    );
    expect(after.rows[0]).toMatchObject({ visibility: 'public', from: null });
  }, 120_000);
  it('(NM) reservation.transferred: false for every existing row; down drops the column', async () => {
    expect(MIGRATIONS).toContain(TRANSFERRED);
    expect(await columns('reservation')).toContain('transferred');
    const { rows } = await client.query<{ n: string }>('SELECT count(*) AS n FROM reservation WHERE transferred');
    expect(Number(rows[0]!.n)).toBe(0);
    await withServerLock(async () => {
      back(db.migrationUrl, stepsTo(TRANSFERRED));
    });
    expect(await columns('reservation')).not.toContain('transferred');
    await withServerLock(async () => {
      up(db.migrationUrl);
    });
    expect(await columns('reservation')).toContain('transferred');
  }, 120_000);

  it('(BG) the merged-profile index: added with merged guests in place; down drops only the index', async () => {
    expect(MIGRATIONS).toContain(MERGED_INTO_INDEX);
    const indexes = async () =>
      (
        await client.query<{ indexname: string }>("SELECT indexname FROM pg_indexes WHERE tablename = 'guest'")
      ).rows.map((row) => row.indexname);
    const organisation = (
      await client.query<{ id: string }>('SELECT organisation_id AS id FROM location WHERE id = $1', [location])
    ).rows[0]!.id;
    const survivor = (
      await client.query<{ id: string }>(
        `INSERT INTO guest (organisation_id, name, blocked, last_activity_at) VALUES ($1, 'Blijft', false, now()) RETURNING id`,
        [organisation],
      )
    ).rows[0]!.id;
    await client.query(
      `INSERT INTO guest (organisation_id, name, blocked, last_activity_at, merged_into_id) VALUES ($1, 'Opgegaan', true, now(), $2)`,
      [organisation, survivor],
    );
    expect(await indexes()).toContain('guest_merged_into_idx');
    await withServerLock(async () => {
      back(db.migrationUrl, stepsTo(MERGED_INTO_INDEX));
    });
    expect(await indexes()).not.toContain('guest_merged_into_idx');
    const kept = await client.query('SELECT 1 FROM guest WHERE merged_into_id = $1', [survivor]);
    expect(kept.rowCount).toBe(1);
    await withServerLock(async () => {
      up(db.migrationUrl);
    });
    expect(await indexes()).toContain('guest_merged_into_idx');
  }, 120_000);
});
