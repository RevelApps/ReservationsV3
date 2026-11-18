import type { INestApplication } from '@nestjs/common';
import { RecommendationList } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff } from '../support/auth-client';
import { grant, signIn } from '../support/authz';
import { FakeClock, onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { ReservationsService } from '../../src/modules/reservations/reservations.service';

// Block B20 acceptance 5: suggestions load within 500 ms (p95), through the
// whole HTTP pipeline — a plan per service, the grouping into suggestions and
// their gains, the ignores and the trigger. The data set (register DR-86,
// interpretation: PERFORMANCE-BUDGETS names none for suggestions) is a busy
// day of a large restaurant: 3 zones, 30 tables of 2, 4 and 6 seats, lunch
// and dinner; per service 40 online bookings the server seated (provisional)
// and 20 bookings without a table.

const BUDGET_MS = 500;
const DATE = '2026-10-14';
const GUEST = { actorType: 'guest' as const, actorId: null };
let tdb: TestDatabase;
let app: INestApplication;
let path: (suffix: string) => string;
let admin: Awaited<ReturnType<typeof signIn>>;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({
    url: tdb.appUrl,
    memberships: false,
    clock: new FakeClock(new Date('2026-09-20T10:00:00.000Z')),
  });
  const org = await services(app).onboarding.createOrganisation(onboardingCommand('decisions-perf'));
  const scope = { organisationId: org.organisationId, locationId: org.locationId };
  path = (suffix) => `/orgs/${org.organisationId}/locations/${org.locationId}${suffix}`;
  const user = await createStaff(app);
  await grant(app, user.id, scope, 'location_manager');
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
  const zones = (
    await owner.query<{ id: string }>('SELECT id FROM zone WHERE location_id = $1 ORDER BY sort_order', [
      org.locationId,
    ])
  ).rows.map((row) => row.id);
  // 20 bookings without a table per service.
  await owner.query(
    `INSERT INTO reservation (organisation_id, location_id, start_at, business_date, time_zone, duration_min,
                              party_size, zone_id, booking_status, channel, source, guest_name)
     SELECT $1, $2, (($3::date + s.start) AT TIME ZONE 'Europe/Amsterdam') + ((i % 8) * interval '15 minutes'),
            $3::date, 'Europe/Amsterdam', 90, 1 + (i % 6), ($4::uuid[])[1 + i % 3], 'confirmed', 'counter', 'phone',
            'Zonder tafel ' || i
     FROM generate_series(1, 20) AS i, (VALUES (time '12:00'), (time '18:00')) AS s(start)`,
    [...params, DATE, zones],
  );
  await owner.end();
  // 40 online bookings per service the server seats (provisional), through the domain.
  const reservations = app.get(ReservationsService);
  let seated = 0;
  for (const start of [12, 18]) {
    for (let i = 0; i < 40; i += 1) {
      const minutes = (i % 10) * 15;
      const time = `${String(start + Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
      try {
        await reservations.create(
          scope,
          {
            date: DATE,
            time,
            partySize: 1 + (i % 4),
            channel: 'online',
            source: 'widget',
            autoSeat: true,
            contact: { name: `Gast ${start}-${i}`, email: `perf-${start}-${i}@example.nl` },
            note: null,
          },
          GUEST,
        );
        seated += 1;
      } catch {
        // Full at that moment: the data set takes what fits.
      }
    }
  }
  expect(seated).toBeGreaterThan(40);
}, 900_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

const p95 = (samples: number[]) => [...samples].sort((x, y) => x - y)[Math.ceil(samples.length * 0.95) - 1]!;

describe('suggestion performance (acceptance 5)', () => {
  it(`suggestions for a busy day load within ${BUDGET_MS} ms (p95)`, async () => {
    const samples: number[] = [];
    let list: RecommendationList | undefined;
    for (let run = 0; run < 20; run += 1) {
      const started = performance.now();
      const res = await admin.send('get', path(`/assignments/recommendations?date=${DATE}`));
      samples.push(performance.now() - started);
      expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
      list = RecommendationList.parse(res.body);
    }
    const value = p95(samples);
    const suggestions = list!.services.reduce((n, service) => n + service.recommendations.length, 0);
    console.warn(
      `recommendations, 2 services: p95 ${value.toFixed(1)} ms over ${samples.length}; ${suggestions} suggestions`,
    );
    expect(list!.services).toHaveLength(2);
    expect(list!.services.every((service) => !service.unavailable)).toBe(true);
    expect(suggestions).toBeGreaterThan(0);
    expect(value).toBeLessThan(BUDGET_MS);
  }, 120_000);
});
