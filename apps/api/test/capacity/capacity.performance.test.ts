import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiError } from '../../src/common/api-error';
import { CapacityService, type CapacityRequest } from '../../src/modules/capacity/capacity.service';
import { FakeClock, onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B12: the full capacity check — lock, reading the floor, services,
// settings and every live booking, then the engine — in under 50 ms (p95)
// for a large restaurant (6 zones, 150 tables, 60 combinations) on a busy
// evening: 150 seated reservations, 300 without a table and 60 live holds,
// with the service limit and arrival pacing switched on.

const BUDGET_MS = 50;
const DATE = '2026-10-06';

let tdb: TestDatabase;
let app: INestApplication;
let capacity: CapacityService;
let scope: { organisationId: string; locationId: string };
let tableIds: string[] = [];
let zoneIds: string[] = [];
const clock = new FakeClock(new Date('2026-10-01T10:00:00.000Z'));

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  capacity = app.get(CapacityService);
  const org = await services(app).onboarding.createOrganisation(onboardingCommand('capacity-perf'));
  scope = { organisationId: org.organisationId, locationId: org.locationId };
  const owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  const params = [org.organisationId, org.locationId];
  await owner.query(
    `INSERT INTO service (organisation_id, location_id, weekday, name, start_time, end_time)
     SELECT $1, $2, d, 'Diner', '17:00', '23:00' FROM generate_series(1, 7) AS d`,
    params,
  );
  await owner.query(
    `INSERT INTO location_capacity_settings (organisation_id, location_id, service_cap, arrival_slot_minutes, arrival_max_per_slot)
     VALUES ($1, $2, 5000, 15, 1000)`,
    params,
  );
  await owner.query(
    `INSERT INTO zone (organisation_id, location_id, name, sort_order) SELECT $1, $2, 'Zone ' || z, z FROM generate_series(1, 6) AS z`,
    params,
  );
  await owner.query(
    `INSERT INTO floor_table (organisation_id, location_id, zone_id, label, seats)
     SELECT z.organisation_id, z.location_id, z.id, 'T' || z.sort_order || '-' || lpad(t::text, 2, '0'), 2 + (t % 4) * 2
     FROM zone z, generate_series(1, 25) AS t WHERE z.location_id = $1`,
    [org.locationId],
  );
  await owner.query(
    `WITH pairs AS (
       SELECT t.organisation_id, t.location_id, t.zone_id, t.id AS a,
              lead(t.id) OVER (PARTITION BY t.zone_id ORDER BY t.label) AS b,
              row_number() OVER (PARTITION BY t.zone_id ORDER BY t.label) AS n
       FROM floor_table t WHERE t.location_id = $1
     ), chosen AS (SELECT * FROM pairs WHERE b IS NOT NULL AND n <= 10),
     combos AS (
       INSERT INTO table_combination (organisation_id, location_id, zone_id, name, seats)
       SELECT organisation_id, location_id, zone_id, 'C-' || a, 8 FROM chosen
       RETURNING id, organisation_id, location_id, zone_id, name
     )
     INSERT INTO combination_table (combination_id, table_id, organisation_id, location_id, zone_id)
     SELECT c.id, x.t, c.organisation_id, c.location_id, c.zone_id
     FROM combos c JOIN chosen ch ON c.name = 'C-' || ch.a, LATERAL (VALUES (ch.a), (ch.b)) AS x(t)`,
    [org.locationId],
  );
  // One seated party per table at 19:00 (17:00 UTC), 105 minutes plus 15 minutes turn time.
  await owner.query(
    `WITH r AS (
       INSERT INTO reservation (organisation_id, location_id, start_at, business_date, time_zone, duration_min, party_size, zone_id, booking_status, channel, source)
       SELECT organisation_id, location_id, timestamptz '${DATE} 17:00+00', '${DATE}', 'Europe/Amsterdam', 105, 2, zone_id, 'confirmed', 'counter', 'phone'
       FROM floor_table WHERE location_id = $1
       RETURNING id, organisation_id, location_id, zone_id
     ), pick AS (
       SELECT r.*, t.id AS table_id FROM (SELECT r.*, row_number() OVER (PARTITION BY zone_id ORDER BY id) AS n FROM r) r
       JOIN (SELECT id, zone_id, row_number() OVER (PARTITION BY zone_id ORDER BY label) AS n FROM floor_table WHERE location_id = $1) t
         ON t.zone_id = r.zone_id AND t.n = r.n
     ), a AS (
       INSERT INTO table_assignment (organisation_id, location_id, reservation_id, table_id, origin, starts_at, ends_at, turn_minutes)
       SELECT organisation_id, location_id, id, table_id, 'staff', timestamptz '${DATE} 17:00+00', timestamptz '${DATE} 18:45+00', 15 FROM pick
       RETURNING id, organisation_id, location_id, table_id
     )
     INSERT INTO table_occupancy (assignment_id, table_id, organisation_id, location_id, occupied)
     SELECT id, table_id, organisation_id, location_id, tstzrange(timestamptz '${DATE} 17:00+00', timestamptz '${DATE} 19:00+00', '[)') FROM a`,
    [org.locationId],
  );
  // 300 parties without a table and 60 live holds, spread over the evening.
  await owner.query(
    `INSERT INTO reservation (organisation_id, location_id, start_at, business_date, time_zone, duration_min, party_size, zone_id, booking_status, channel, source)
     SELECT z.organisation_id, z.location_id, timestamptz '${DATE} 15:00+00' + ((i % 21) * interval '15 minutes'), '${DATE}', 'Europe/Amsterdam',
            90, 2, z.id, CASE WHEN i % 7 = 0 THEN 'request' ELSE 'confirmed' END, 'online', 'widget'
     FROM generate_series(1, 300) AS i JOIN zone z ON z.location_id = $1 AND z.sort_order = 1 + (i % 6)`,
    [org.locationId],
  );
  await owner.query(
    `INSERT INTO capacity_hold (organisation_id, location_id, business_date, start_at, duration_min, party_size, zone_id, channel, created_at, expires_at)
     SELECT z.organisation_id, z.location_id, '${DATE}', timestamptz '${DATE} 16:00+00' + ((i % 12) * interval '15 minutes'),
            90, 2, z.id, 'online', timestamptz '2026-10-01 10:00+00', timestamptz '2026-10-01 10:10+00'
     FROM generate_series(1, 60) AS i JOIN zone z ON z.location_id = $1 AND z.sort_order = 1 + (i % 6)`,
    [org.locationId],
  );
  tableIds = (
    await owner.query('SELECT id FROM floor_table WHERE location_id = $1 ORDER BY label', [org.locationId])
  ).rows.map((row: { id: string }) => row.id);
  zoneIds = (
    await owner.query('SELECT id FROM zone WHERE location_id = $1 ORDER BY sort_order', [org.locationId])
  ).rows.map((row: { id: string }) => row.id);
  await owner.end();
}, 300_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

const p95 = (samples: number[]) => [...samples].sort((a, b) => a - b)[Math.ceil(samples.length * 0.95) - 1]!;

/** A mix: tables free later in the evening, taken tables (refused), and zones without a table. */
function request(i: number): CapacityRequest {
  const base = { date: DATE, partySize: 2, channel: 'counter' as const, durationMinutes: 90 };
  if (i % 3 === 0) return { ...base, time: '21:30', seatId: tableIds[i % tableIds.length] };
  if (i % 3 === 1) return { ...base, time: '19:30', seatId: tableIds[i % tableIds.length] };
  return { ...base, time: ['17:30', '18:45', '20:15'][i % 3]!, zoneId: zoneIds[i % zoneIds.length] };
}

describe('capacity-check performance', () => {
  it(`the full check under ${BUDGET_MS} ms (p95, lock and database reads included)`, async () => {
    const outcomes = { ok: 0, refused: 0 };
    const run = async (i: number) => {
      try {
        await capacity.check(scope, request(i));
        outcomes.ok += 1;
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        outcomes.refused += 1;
      }
    };
    for (let i = 0; i < 6; i += 1) await run(i);
    const samples: number[] = [];
    for (let i = 0; i < 90; i += 1) {
      const started = performance.now();
      await run(i);
      samples.push(performance.now() - started);
    }
    console.warn(
      `capacity check: p95 ${p95(samples).toFixed(1)} ms over ${samples.length} (${outcomes.ok} ok, ${outcomes.refused} refused)`,
    );
    expect(outcomes.ok).toBeGreaterThan(0);
    expect(outcomes.refused).toBeGreaterThan(0);
    expect(p95(samples)).toBeLessThan(BUDGET_MS);
  });
});
