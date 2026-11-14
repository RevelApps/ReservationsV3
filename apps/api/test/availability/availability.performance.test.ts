import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AvailabilityCache } from '../../src/modules/availability/availability-cache';
import { AvailabilityService } from '../../src/modules/availability/availability.service';
import { ReservationsService } from '../../src/modules/reservations/reservations.service';
import { createStaff } from '../support/auth-client';
import { grant } from '../support/authz';
import { FakeClock, onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B14 acceptance 2: a month query with 1,000 reservations in under
// 300 ms (p95) and a day query in under 200 ms, in a large restaurant (6
// zones, 150 tables, dinner 17:00–23:00 every day). 600 reservations are
// seated through the domain (tables and occupancy as in production), 400 hold
// zone capacity without a table. Every sample is computed without the cache;
// the cache only makes it faster.

const MONTH_BUDGET_MS = 300;
const DAY_BUDGET_MS = 200;
const MONTH = '2026-10';

let tdb: TestDatabase;
let app: INestApplication;
let availability: AvailabilityService;
let cache: AvailabilityCache;
let scope: { organisationId: string; locationId: string };

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({
    url: tdb.appUrl,
    memberships: false,
    clock: new FakeClock(new Date('2026-09-20T10:00:00.000Z')),
  });
  availability = app.get(AvailabilityService);
  cache = app.get(AvailabilityCache);
  const reservations = app.get(ReservationsService);
  const org = await services(app).onboarding.createOrganisation(onboardingCommand('availability-perf'));
  scope = { organisationId: org.organisationId, locationId: org.locationId };
  const user = await createStaff(app);
  await grant(app, user.id, scope, 'location_manager');
  const actor = { actorType: 'staff' as const, actorId: user.id };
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
    `INSERT INTO floor_table (organisation_id, location_id, zone_id, label, seats)
     SELECT z.organisation_id, z.location_id, z.id, 'T' || z.sort_order || '-' || lpad(t::text, 2, '0'), 4
     FROM zone z, generate_series(1, 25) AS t WHERE z.location_id = $1`,
    [org.locationId],
  );
  // 400 without a table, spread over the month's evenings.
  await owner.query(
    `INSERT INTO reservation (organisation_id, location_id, start_at, business_date, time_zone, duration_min, party_size, zone_id, booking_status, channel, source)
     SELECT z.organisation_id, z.location_id,
            (d::date + time '17:00' + ((i % 20) * interval '15 minutes')) AT TIME ZONE 'Europe/Amsterdam',
            d::date, 'Europe/Amsterdam', 90, 2, z.id, 'confirmed', 'online', 'widget'
     FROM generate_series(1, 400) AS i
     JOIN zone z ON z.location_id = $1 AND z.sort_order = 1 + (i % 6)
     CROSS JOIN LATERAL (SELECT date '${MONTH}-01' + (i % 31) AS d) AS day`,
    [org.locationId],
  );
  const tables = (
    await owner.query('SELECT id FROM floor_table WHERE location_id = $1 ORDER BY label', [org.locationId])
  ).rows as { id: string }[];
  await owner.end();
  // 600 seated: 20 per evening for 30 evenings, at two sittings.
  for (let i = 0; i < 600; i += 1) {
    const date = `${MONTH}-${String(1 + (i % 30)).padStart(2, '0')}`;
    await reservations.create(
      scope,
      {
        date,
        time: i % 2 ? '18:00' : '20:30',
        partySize: 2,
        channel: 'counter',
        durationMinutes: 120,
        seatId: tables[Math.floor(i / 30) % tables.length]!.id,
        source: 'phone',
      },
      actor,
    );
  }
}, 900_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

const p95 = (samples: number[]) => [...samples].sort((a, b) => a - b)[Math.ceil(samples.length * 0.95) - 1]!;

async function measure(work: () => Promise<unknown>, rounds: number): Promise<number[]> {
  const samples: number[] = [];
  for (let i = 0; i < rounds; i += 1) {
    cache.clear();
    const started = performance.now();
    await work();
    samples.push(performance.now() - started);
  }
  return samples;
}

describe('availability performance (acceptance 2)', () => {
  it(`a month query with 1,000 reservations under ${MONTH_BUDGET_MS} ms (p95), without the cache`, async () => {
    const result = await availability.month(scope, { month: MONTH, pax: 2, channel: 'online' });
    expect(result.days.filter((day) => day.status === 'bookable').length).toBeGreaterThan(25);
    const online = await measure(() => availability.month(scope, { month: MONTH, pax: 2, channel: 'online' }), 20);
    const counter = await measure(() => availability.month(scope, { month: MONTH, pax: 4, channel: 'counter' }), 20);
    const samples = [...online, ...counter];
    console.warn(`month: p95 ${p95(samples).toFixed(1)} ms over ${samples.length}`);
    expect(p95(samples)).toBeLessThan(MONTH_BUDGET_MS);
  });

  it(`a day query under ${DAY_BUDGET_MS} ms (p95), without the cache; with the cache it is faster still`, async () => {
    const dates = Array.from({ length: 30 }, (_, i) => `${MONTH}-${String(i + 1).padStart(2, '0')}`);
    const samples = await measure(async () => {
      for (const date of dates.slice(0, 1)) await availability.day(scope, { date, pax: 2, channel: 'online' });
    }, 1);
    for (const date of dates) {
      samples.push(...(await measure(() => availability.day(scope, { date, pax: 2, channel: 'counter' }), 1)));
    }
    console.warn(`day: p95 ${p95(samples).toFixed(1)} ms over ${samples.length}`);
    expect(p95(samples)).toBeLessThan(DAY_BUDGET_MS);
    const warm: number[] = [];
    for (let i = 0; i < 20; i += 1) {
      const started = performance.now();
      await availability.day(scope, { date: dates[3]!, pax: 2, channel: 'counter' });
      warm.push(performance.now() - started);
    }
    console.warn(`day, cached: p95 ${p95(warm).toFixed(1)} ms`);
    expect(p95(warm)).toBeLessThan(p95(samples));
  });
});
