import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ReservationsService } from '../../src/modules/reservations/reservations.service';
import { createStaff } from '../support/auth-client';
import { grant } from '../support/authz';
import { onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B13 acceptance 9: a status change in under 200 ms (p95) — with the
// real permission check, the capacity lock, the table write and the audit
// event — in a large restaurant (6 zones, 150 tables) on a busy evening:
// 150 seated reservations made through the domain and 300 without a table.

const BUDGET_MS = 200;
const DATE = '2026-10-06';

let tdb: TestDatabase;
let app: INestApplication;
let reservations: ReservationsService;
let scope: { organisationId: string; locationId: string };
let actor: { actorType: 'staff'; actorId: string };
const made: string[] = [];

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false });
  reservations = app.get(ReservationsService);
  const org = await services(app).onboarding.createOrganisation(onboardingCommand('reservations-perf'));
  scope = { organisationId: org.organisationId, locationId: org.locationId };
  const user = await createStaff(app);
  await grant(app, user.id, scope, 'location_manager');
  actor = { actorType: 'staff', actorId: user.id };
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
  await owner.query(
    `INSERT INTO reservation (organisation_id, location_id, start_at, business_date, time_zone, duration_min, party_size, zone_id, booking_status, channel, source)
     SELECT z.organisation_id, z.location_id, timestamptz '${DATE} 15:00+00' + ((i % 21) * interval '15 minutes'), '${DATE}', 'Europe/Amsterdam',
            90, 2, z.id, 'confirmed', 'online', 'widget'
     FROM generate_series(1, 300) AS i JOIN zone z ON z.location_id = $1 AND z.sort_order = 1 + (i % 6)`,
    [org.locationId],
  );
  const tables = (
    await owner.query('SELECT id FROM floor_table WHERE location_id = $1 ORDER BY label', [org.locationId])
  ).rows as { id: string }[];
  await owner.end();
  for (const [index, table] of tables.entries()) {
    const reservation = await reservations.create(
      scope,
      {
        date: DATE,
        time: index % 2 ? '18:00' : '20:30',
        partySize: 2,
        channel: 'counter',
        durationMinutes: 120,
        seatId: table.id,
        source: 'phone',
      },
      actor,
    );
    made.push(reservation.id);
  }
}, 600_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

const p95 = (samples: number[]) => [...samples].sort((a, b) => a - b)[Math.ceil(samples.length * 0.95) - 1]!;

describe('status-change performance (acceptance 9)', () => {
  it(`a status change under ${BUDGET_MS} ms (p95)`, async () => {
    const samples: number[] = [];
    const time = async (work: () => Promise<unknown>) => {
      const started = performance.now();
      await work();
      samples.push(performance.now() - started);
    };
    for (const id of made.slice(0, 40)) {
      await time(() => reservations.setVisit(scope, id, 'arrived', actor));
      await time(() => reservations.setVisit(scope, id, 'seated', actor));
      await time(() => reservations.setVisit(scope, id, 'done', actor));
      await time(() => reservations.setVisit(scope, id, 'seated', actor));
    }
    for (const id of made.slice(40, 80)) {
      await time(() => reservations.cancel(scope, id, actor));
      await time(() => reservations.restore(scope, id, actor));
      await time(() => reservations.markNoShow(scope, id, actor));
    }
    console.warn(`status change: p95 ${p95(samples).toFixed(1)} ms over ${samples.length}`);
    expect(p95(samples)).toBeLessThan(BUDGET_MS);
  });
});
