import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Occupancy } from '../../src/modules/constraints/constraint-engine';
import { ConstraintsService, type SeatingRequest } from '../../src/modules/constraints/constraints.service';
import { onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B11 acceptance 5: the feasible set of one reservation in under 50 ms,
// of a whole service in under 500 ms — including reading the floor, services
// and settings from the database — for a large restaurant (6 zones, 150
// tables, 60 combinations, blocks) with a full evening of 300 bookings.

const ONE_BUDGET_MS = 50;
const SERVICE_BUDGET_MS = 500;
const BOOKINGS = 300;

let tdb: TestDatabase;
let app: INestApplication;
let engine: ConstraintsService;
let scope: { organisationId: string; locationId: string };
let seatIds: string[] = [];
const DATE = '2026-10-06';

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false });
  engine = app.get(ConstraintsService);
  const org = await services(app).onboarding.createOrganisation(onboardingCommand('constraints-perf'));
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
    `INSERT INTO zone (organisation_id, location_id, name, sort_order) SELECT $1, $2, 'Zone ' || z, z FROM generate_series(1, 6) AS z`,
    params,
  );
  await owner.query(
    `INSERT INTO floor_table (organisation_id, location_id, zone_id, label, seats, attributes)
     SELECT z.organisation_id, z.location_id, z.id, 'T' || z.sort_order || '-' || t, 2 + (t % 4) * 2,
            CASE WHEN t % 6 = 0 THEN ARRAY['wheelchair'] ELSE '{}' END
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
  await owner.query(
    `INSERT INTO table_block (organisation_id, location_id, table_id, starts_at, ends_at, reason)
     SELECT organisation_id, location_id, id, timestamptz '2026-10-06 17:00+00', timestamptz '2026-10-06 19:00+00', 'maintenance'
     FROM (SELECT * FROM floor_table WHERE location_id = $1 ORDER BY label LIMIT 12) t`,
    [org.locationId],
  );
  const tables = await owner.query('SELECT id FROM floor_table WHERE location_id = $1 ORDER BY label', [
    org.locationId,
  ]);
  const combos = await owner.query('SELECT id FROM table_combination WHERE location_id = $1 ORDER BY name', [
    org.locationId,
  ]);
  seatIds = [...tables.rows, ...combos.rows].map((row: { id: string }) => row.id);
  await owner.end();
}, 300_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

/** A full evening: bookings spread over 17:00–22:00 (Amsterdam, UTC+2), 90 minutes each. */
function evening(): { occupancies: Occupancy[]; requests: SeatingRequest[] } {
  const occupancies: Occupancy[] = [];
  const requests: SeatingRequest[] = [];
  for (let i = 0; i < BOOKINGS; i += 1) {
    const minute = 17 * 60 + (i % 21) * 15;
    const startsAt = new Date(Date.UTC(2026, 9, 6, 0, minute - 120));
    occupancies.push({
      reservationId: `r${i}`,
      seatId: seatIds[i % seatIds.length]!,
      startsAt,
      endsAt: new Date(startsAt.getTime() + 90 * 60_000),
    });
    requests.push({
      reservationId: `r${i}`,
      date: DATE,
      time: `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`,
      partySize: 1 + (i % 8),
      channel: i % 3 === 0 ? 'online' : 'counter',
      durationMinutes: 90,
      requiredAttributes: i % 10 === 0 ? ['wheelchair'] : [],
    });
  }
  return { occupancies, requests };
}

const p95 = (samples: number[]) => [...samples].sort((a, b) => a - b)[Math.ceil(samples.length * 0.95) - 1]!;

describe('feasible-set performance (acceptance 5)', () => {
  it(`one reservation under ${ONE_BUDGET_MS} ms (p95, database read included)`, async () => {
    const { occupancies, requests } = evening();
    for (const request of requests.slice(0, 5)) await engine.feasibleSet(scope, request, occupancies);
    const samples: number[] = [];
    for (const request of requests.slice(0, 60)) {
      const started = performance.now();
      const set = await engine.feasibleSet(scope, request, occupancies);
      samples.push(performance.now() - started);
      expect(set.feasible.length + set.discarded.length).toBe(210);
    }
    console.warn(`feasible set, one reservation: p95 ${p95(samples).toFixed(1)} ms over ${samples.length}`);
    expect(p95(samples)).toBeLessThan(ONE_BUDGET_MS);
  });

  it(`a whole service (${BOOKINGS} reservations) under ${SERVICE_BUDGET_MS} ms`, async () => {
    const { occupancies, requests } = evening();
    await engine.feasibleSets(scope, DATE, requests, occupancies);
    const samples: number[] = [];
    for (let round = 0; round < 5; round += 1) {
      const started = performance.now();
      const sets = await engine.feasibleSets(scope, DATE, requests, occupancies);
      samples.push(performance.now() - started);
      expect(sets).toHaveLength(BOOKINGS);
      expect(sets.some((set) => set.feasible.length > 0)).toBe(true);
    }
    const worst = Math.max(...samples);
    console.warn(`feasible sets, whole service: worst ${worst.toFixed(1)} ms over ${samples.length} runs`);
    expect(worst).toBeLessThan(SERVICE_BUDGET_MS);
  });
});
