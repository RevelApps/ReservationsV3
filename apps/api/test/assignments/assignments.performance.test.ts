import type { INestApplication } from '@nestjs/common';
import { ReservationList } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B18 acceptance 7: assigning a table (PATCH with a seat: the capacity
// check under the lock, the assignment service, audit) in under 300 ms (p95),
// and the "to be assigned" work list over 1,000 reservations in under 800 ms,
// through the whole HTTP pipeline. A large restaurant: 6 zones, 150 tables,
// dinner 17:00–23:00 every day; 1,000 reservations without a table on one
// date, plus 600 seated ones across the month.

const ASSIGN_BUDGET_MS = 300;
const LIST_BUDGET_MS = 800;
const BUSY = '2026-10-14';
let tdb: TestDatabase;
let app: INestApplication;
let path: (suffix: string) => string;
let tables: string[];
let zones: string[];
let admin: Awaited<ReturnType<typeof signIn>>;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({
    url: tdb.appUrl,
    memberships: false,
    clock: new FakeClock(new Date('2026-09-20T10:00:00.000Z')),
  });
  const org = await services(app).onboarding.createOrganisation(onboardingCommand('assign-perf'));
  path = (suffix) => `/orgs/${org.organisationId}/locations/${org.locationId}${suffix}`;
  const user = await createStaff(app);
  await grant(app, user.id, { organisationId: org.organisationId, locationId: org.locationId }, 'location_manager');
  admin = await signIn(app, user.email);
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
  tables = (
    await owner.query<{ id: string }>('SELECT id FROM floor_table WHERE location_id = $1 ORDER BY label', [
      org.locationId,
    ])
  ).rows.map((row) => row.id);
  zones = (
    await owner.query<{ id: string }>('SELECT id FROM zone WHERE location_id = $1 ORDER BY sort_order', [
      org.locationId,
    ])
  ).rows.map((row) => row.id);
  // 1,000 bookings without a table on the busy date (the work list), as block B17's day view.
  await owner.query(
    `INSERT INTO reservation (organisation_id, location_id, start_at, business_date, time_zone, duration_min,
                              party_size, zone_id, booking_status, channel, source, guest_name)
     SELECT $1, $2, (($3::date + time '17:00') AT TIME ZONE 'Europe/Amsterdam') + ((i % 20) * interval '15 minutes'),
            $3::date, 'Europe/Amsterdam', 90, 1 + (i % 4), $4::uuid, 'confirmed', 'counter', 'phone',
            'Werklijst ' || lpad(i::text, 4, '0')
     FROM generate_series(1, 1000) AS i`,
    [...params, BUSY, zones[0]],
  );
  await owner.end();
  // 600 seated reservations across the month (not the busy date, whose zone the
  // seeded rows already fill), through the domain: assignments and occupancy.
  for (let i = 0; i < 600; i += 1) {
    const day = 1 + (i % 29);
    const res = await admin.send(
      'post',
      path('/reservations'),
      {
        date: `2026-10-${String(day >= 14 ? day + 1 : day).padStart(2, '0')}`,
        time: i % 2 ? '18:00' : '20:30',
        partySize: 2,
        channel: 'counter',
        durationMinutes: 120,
        seat: { type: 'table', id: tables[Math.floor(i / 30) % tables.length]! },
      },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
  }
}, 900_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

const p95 = (samples: number[]) => [...samples].sort((x, y) => x - y)[Math.ceil(samples.length * 0.95) - 1]!;

describe('table assignment performance (acceptance 7)', () => {
  it(`the work list of 1,000 reservations loads in under ${LIST_BUDGET_MS} ms`, async () => {
    const samples: number[] = [];
    let items = 0;
    for (let i = 0; i < 10; i += 1) {
      const started = performance.now();
      const res = await admin.send('get', path(`/reservations?from=${BUSY}&to=${BUSY}&unassigned=true`));
      samples.push(performance.now() - started);
      expect(res.status).toBe(200);
      items = ReservationList.parse(res.body).items.length;
    }
    expect(items).toBe(1000);
    const worst = p95(samples);
    console.warn(`work list p95 ${worst.toFixed(1)} ms over ${samples.length} loads`);
    expect(worst).toBeLessThan(LIST_BUDGET_MS);
  });

  it(`assigning a table takes under ${ASSIGN_BUDGET_MS} ms (p95)`, async () => {
    const list = ReservationList.parse(
      (await admin.send('get', path(`/reservations?from=${BUSY}&to=${BUSY}&unassigned=true`))).body,
    ).items;
    const samples: number[] = [];
    for (let i = 0; i < 40; i += 1) {
      const target = list[i * 20]!;
      const started = performance.now();
      const res = await admin.send(
        'patch',
        path(`/reservations/${target.id}`),
        // Tables of zones 2–3: zone 1 holds the 1,000 seeded guests (its zone limit is long reached).
        { version: target.version, patch: { seat: { type: 'table', id: tables[25 + i]! } } },
        { headers: idempotency() },
      );
      samples.push(performance.now() - started);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
    }
    const worst = p95(samples);
    console.warn(`assign p95 ${worst.toFixed(1)} ms over ${samples.length} assignments`);
    expect(worst).toBeLessThan(ASSIGN_BUDGET_MS);
  });
});
