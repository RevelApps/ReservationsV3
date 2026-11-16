import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ReservationsService } from '../../src/modules/reservations/reservations.service';
import { createStaff } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B15 acceptance 8: POST /reservations in under 400 ms (p95) including
// the capacity check under the lock, through the whole HTTP pipeline (session,
// permission, idempotency store, guest matching, audit). A large restaurant:
// 6 zones, 150 tables, dinner 17:00–23:00 every day, 600 reservations already
// seated in the month. Staff bookings name a table; public bookings let the
// server choose one.

const BUDGET_MS = 400;
let tdb: TestDatabase;
let app: INestApplication;
let scope: { organisationId: string; locationId: string };
let tables: string[];
let admin: Awaited<ReturnType<typeof signIn>>;
const MONTH = '2026-10';

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  tdb = await startTestDatabase();
  app = await startTestApp({
    url: tdb.appUrl,
    memberships: false,
    clock: new FakeClock(new Date('2026-09-20T10:00:00.000Z')),
  });
  const org = await services(app).onboarding.createOrganisation(onboardingCommand('res-api-perf'));
  scope = { organisationId: org.organisationId, locationId: org.locationId };
  const user = await createStaff(app);
  await grant(app, user.id, scope, 'location_manager');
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
  await owner.end();
  const reservations = app.get(ReservationsService);
  const actor = { actorType: 'staff' as const, actorId: user.id };
  for (let i = 0; i < 600; i += 1) {
    await reservations.create(
      scope,
      {
        date: `${MONTH}-${String(1 + (i % 30)).padStart(2, '0')}`,
        time: i % 2 ? '18:00' : '20:30',
        partySize: 2,
        channel: 'counter',
        durationMinutes: 120,
        seatId: tables[Math.floor(i / 30) % tables.length]!,
        source: 'phone',
      },
      actor,
    );
  }
}, 900_000);

afterAll(async () => {
  delete process.env.TRUST_PROXY;
  await app?.close();
  await tdb?.stop();
});

const p95 = (samples: number[]) => [...samples].sort((x, y) => x - y)[Math.ceil(samples.length * 0.95) - 1]!;

describe('POST /reservations performance (acceptance 8)', () => {
  it(`staff and public bookings under ${BUDGET_MS} ms (p95), including the capacity check`, async () => {
    const samples: number[] = [];
    const path = `/orgs/${scope.organisationId}/locations/${scope.locationId}/reservations`;
    for (let i = 0; i < 40; i += 1) {
      const started = performance.now();
      const res = await admin.send(
        'post',
        path,
        {
          date: `${MONTH}-${String(1 + (i % 28)).padStart(2, '0')}`,
          time: '19:00',
          partySize: 2,
          channel: 'counter',
          seat: { type: 'table', id: tables[100 + (i % 50)]! },
          guest: { name: `Perf ${i}`, email: `perf${i}@example.nl` },
        },
        { headers: idempotency() },
      );
      samples.push(performance.now() - started);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
    }
    for (let i = 0; i < 20; i += 1) {
      const started = performance.now();
      const res = await request(app.getHttpServer())
        .post('/public/book/pub-res-api-perf/reservations')
        .set('X-Forwarded-For', `192.0.2.${i + 1}`)
        .set('Idempotency-Key', `perf-public-${i}-${Date.now()}`)
        .send({
          date: `${MONTH}-${String(1 + (i % 28)).padStart(2, '0')}`,
          time: '21:00',
          partySize: 2,
          language: 'nl',
          guest: { name: `Online ${i}`, email: `online${i}@example.nl`, phone: '+31 6 1234 5678' },
        });
      samples.push(performance.now() - started);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
    }
    console.warn(`POST /reservations: p95 ${p95(samples).toFixed(1)} ms over ${samples.length}`);
    expect(p95(samples)).toBeLessThan(BUDGET_MS);
  });
});
