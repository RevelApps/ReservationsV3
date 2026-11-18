import type { INestApplication } from '@nestjs/common';
import { LocationReport, OrganisationReport } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff } from '../support/auth-client';
import { grant, signIn } from '../support/authz';
import { FakeClock, onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B21a acceptance 6: a report answers within 1 s (p95) on a year of
// data, through the whole HTTP pipeline. The data set: a large restaurant —
// 30 tables in 3 zones, lunch and dinner every day — with 150 reservations a
// day for 365 days (54,750), a mix of statuses, half of them on a table, a
// third with a guest profile.

const BUDGET_MS = 1_000;
const FROM = '2025-09-25';
const TO = '2026-09-24';
let tdb: TestDatabase;
let app: INestApplication;
let path: (suffix: string) => string;
let orgPath: string;
let admin: Awaited<ReturnType<typeof signIn>>;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({
    url: tdb.appUrl,
    memberships: false,
    clock: new FakeClock(new Date('2026-09-24T20:00:00.000Z')),
  });
  const org = await services(app).onboarding.createOrganisation(onboardingCommand('reports-perf'));
  path = (suffix) => `/orgs/${org.organisationId}/locations/${org.locationId}${suffix}`;
  orgPath = `/orgs/${org.organisationId}/reports/summary`;
  const user = await createStaff(app);
  await grant(app, user.id, { organisationId: org.organisationId }, 'organisation_admin');
  admin = await signIn(app, user.email);
  const owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  const params = [org.organisationId, org.locationId];
  await owner.query(
    `INSERT INTO service (organisation_id, location_id, weekday, name, start_time, end_time)
     SELECT $1, $2, d, s.name, s.start_time::time, s.end_time::time
     FROM generate_series(1, 7) AS d,
          (VALUES ('Lunch', '12:00', '15:00'), ('Diner', '17:00', '22:30')) AS s(name, start_time, end_time)`,
    params,
  );
  await owner.query(
    `INSERT INTO zone (organisation_id, location_id, name, sort_order) SELECT $1, $2, 'Zone ' || z, z FROM generate_series(1, 3) AS z`,
    params,
  );
  await owner.query(
    `INSERT INTO floor_table (organisation_id, location_id, zone_id, label, seats)
     SELECT z.organisation_id, z.location_id, z.id, 'T' || z.sort_order || '-' || lpad(t::text, 2, '0'),
            (ARRAY[2, 2, 4, 4, 6])[1 + t % 5]
     FROM zone z, generate_series(1, 10) AS t WHERE z.location_id = $1`,
    [org.locationId],
  );
  await owner.query(
    `INSERT INTO guest (organisation_id, name) SELECT $1, 'Gast ' || g FROM generate_series(1, 2000) AS g`,
    [org.organisationId],
  );
  await owner.query(
    `WITH days AS (SELECT d::date AS day FROM generate_series($3::date, $4::date, interval '1 day') AS d),
          zones AS (SELECT array_agg(id ORDER BY sort_order) AS ids FROM zone WHERE location_id = $2),
          guests AS (SELECT array_agg(id) AS ids FROM guest WHERE organisation_id = $1)
     INSERT INTO reservation (organisation_id, location_id, start_at, business_date, time_zone, duration_min,
                              party_size, zone_id, booking_status, visit_status, channel, source, guest_id,
                              seated_at, left_at, arrived_at, cancelled_at, no_show_at, guest_name)
     SELECT $1, $2, s.start_at, days.day, 'Europe/Amsterdam', 90, 1 + i % 6, zones.ids[1 + i % 3],
            CASE WHEN i % 20 = 0 THEN 'cancelled' WHEN i % 25 = 1 THEN 'no_show' ELSE 'confirmed' END,
            CASE WHEN i % 20 = 0 OR i % 25 = 1 THEN 'expected' ELSE 'done' END,
            'counter', (ARRAY['phone', 'widget', 'google', 'walkin'])[1 + i % 4],
            CASE WHEN i % 3 = 0 AND guests.ids IS NOT NULL THEN guests.ids[1 + (i * 7 + extract(doy FROM days.day)::int) % 2000] END,
            CASE WHEN i % 20 <> 0 AND i % 25 <> 1 THEN s.start_at END,
            CASE WHEN i % 20 <> 0 AND i % 25 <> 1 THEN s.start_at + interval '85 minutes' END,
            CASE WHEN i % 20 <> 0 AND i % 25 <> 1 THEN s.start_at END,
            CASE WHEN i % 20 = 0 THEN s.start_at - interval '1 day' END,
            CASE WHEN i % 20 <> 0 AND i % 25 = 1 THEN s.start_at + interval '30 minutes' END,
            'Gast ' || i
     FROM days, zones, guests, generate_series(1, 150) AS i,
          LATERAL (SELECT ((days.day + CASE WHEN i % 3 = 0 THEN time '12:00' ELSE time '17:30' END)
                           AT TIME ZONE 'Europe/Amsterdam') + ((i % 10) * interval '15 minutes') AS start_at) AS s`,
    [...params, FROM, TO],
  );
  await owner.query(
    `WITH tables AS (SELECT array_agg(id ORDER BY label) AS ids FROM floor_table WHERE location_id = $1)
     INSERT INTO table_assignment (organisation_id, location_id, reservation_id, table_id, origin, starts_at, ends_at, turn_minutes)
     SELECT r.organisation_id, r.location_id, r.id, tables.ids[1 + (row_number() OVER (ORDER BY r.id))::int % 30],
            'staff', r.start_at, r.start_at + interval '90 minutes', 15
     FROM reservation r, tables
     WHERE r.location_id = $1 AND r.booking_status = 'confirmed' AND r.party_size % 2 = 0`,
    [org.locationId],
  );
  const counted = await owner.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM reservation WHERE location_id = $1',
    [org.locationId],
  );
  expect(counted.rows[0]!.n).toBe(54_750);
  await owner.query('ANALYZE');
  await owner.end();
}, 900_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

const p95 = (samples: number[]) => [...samples].sort((x, y) => x - y)[Math.ceil(samples.length * 0.95) - 1]!;

async function measure(url: string, runs: number, schema: { parse: (v: unknown) => unknown }) {
  const samples: number[] = [];
  for (let run = 0; run < runs; run += 1) {
    const started = performance.now();
    const res = await admin.send('get', url);
    samples.push(performance.now() - started);
    expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
    schema.parse(res.body);
  }
  return p95(samples);
}

describe('report performance (acceptance 6)', () => {
  it(`a year of data answers within ${BUDGET_MS} ms (p95), the location and the organisation`, async () => {
    const location = await measure(path(`/reports/summary?from=${FROM}&to=${TO}`), 10, LocationReport);
    const organisation = await measure(`${orgPath}?from=${FROM}&to=${TO}`, 10, OrganisationReport);
    console.warn(
      `reports, 54,750 reservations over 365 days: location p95 ${location.toFixed(1)} ms, organisation p95 ${organisation.toFixed(1)} ms`,
    );
    expect(location).toBeLessThan(BUDGET_MS);
    expect(organisation).toBeLessThan(BUDGET_MS);
  }, 180_000);
});
