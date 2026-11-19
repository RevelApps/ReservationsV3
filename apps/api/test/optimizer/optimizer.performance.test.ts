import type { INestApplication } from '@nestjs/common';
import { ApplyPlanResult, Plan, RecommendationList } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { applyBody } from './optimizer-setup';

// Block B19 acceptance 5 (PERFORMANCE-BUDGETS: table optimisation of a whole
// service, 2 s soft, 5 s hard): a plan for a full service through the whole
// HTTP pipeline. A large restaurant: 6 zones, 150 tables of 2, 4 and 6 seats,
// dinner 17:00–23:00; 150 reservations of 1–6 guests without a table in one
// service, which the plan must seat. The plan is applied in one transaction.

const SOFT_MS = 2_000;
/** Block B20 acceptance 5: suggestions for one service of 150 reservations (human review #4 finding 2). */
const RECOMMENDATIONS_MS = 500;
const DATE = '2026-10-14';
let tdb: TestDatabase;
let app: INestApplication;
let path: (suffix: string) => string;
let serviceId: string;
let admin: Awaited<ReturnType<typeof signIn>>;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({
    url: tdb.appUrl,
    memberships: false,
    clock: new FakeClock(new Date('2026-09-20T10:00:00.000Z')),
  });
  const org = await services(app).onboarding.createOrganisation(onboardingCommand('optimizer-perf'));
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
  serviceId = (
    await owner.query<{ id: string }>(
      `SELECT id FROM service WHERE location_id = $1 AND weekday = extract(isodow FROM $2::date)`,
      [org.locationId, DATE],
    )
  ).rows[0]!.id;
  await owner.query(
    `INSERT INTO zone (organisation_id, location_id, name, sort_order) SELECT $1, $2, 'Zone ' || z, z FROM generate_series(1, 6) AS z`,
    params,
  );
  await owner.query(
    `INSERT INTO floor_table (organisation_id, location_id, zone_id, label, seats, attributes)
     SELECT z.organisation_id, z.location_id, z.id, 'T' || z.sort_order || '-' || lpad(t::text, 2, '0'),
            (ARRAY[2, 2, 4, 4, 6])[1 + t % 5], CASE WHEN t % 7 = 0 THEN '{window}'::text[] ELSE '{}'::text[] END
     FROM zone z, generate_series(1, 25) AS t WHERE z.location_id = $1`,
    [org.locationId],
  );
  const zones = (
    await owner.query<{ id: string }>('SELECT id FROM zone WHERE location_id = $1 ORDER BY sort_order', [
      org.locationId,
    ])
  ).rows.map((row) => row.id);
  await owner.query(
    `INSERT INTO reservation (organisation_id, location_id, start_at, business_date, time_zone, duration_min,
                              party_size, zone_id, booking_status, channel, source, guest_name, preferred_attributes)
     SELECT $1, $2, (($3::date + time '17:00') AT TIME ZONE 'Europe/Amsterdam') + ((i % 20) * interval '15 minutes'),
            $3::date, 'Europe/Amsterdam', 90 + (i % 3) * 15, 1 + (i % 6), ($4::uuid[])[1 + i % 6], 'confirmed',
            'counter', 'phone', 'Plan ' || lpad(i::text, 3, '0'),
            CASE WHEN i % 9 = 0 THEN '{window}'::text[] ELSE '{}'::text[] END
     FROM generate_series(1, 150) AS i`,
    [...params, DATE, zones],
  );
  await owner.end();
}, 900_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

describe('optimizer performance (acceptance 5)', () => {
  it(`a plan for a whole service of 150 reservations is ready within ${SOFT_MS} ms`, async () => {
    const samples: number[] = [];
    let plan: Plan | undefined;
    for (let run = 0; run < 3; run += 1) {
      const started = performance.now();
      const res = await admin.send(
        'post',
        path('/assignments/plan'),
        { date: DATE, serviceId },
        { headers: idempotency() },
      );
      samples.push(performance.now() - started);
      expect(res.status, JSON.stringify(res.body).slice(0, 500)).toBe(200);
      plan = Plan.parse(res.body);
    }
    const worst = Math.max(...samples);
    console.warn(`plan, 150 reservations: worst ${worst.toFixed(1)} ms over ${samples.length} runs`);
    expect(worst).toBeLessThan(SOFT_MS);
    expect(plan!.moves).toHaveLength(150);
    expect(plan!.unseated).toEqual([]);
    expect(plan!.score.total).toBeGreaterThanOrEqual(plan!.firstFit.total);

    // Block B20 acceptance 5 (human review #4 finding 2; block B26): the suggestions of the same
    // service — a fresh plan, 150 moves to group and score — within 500 ms, worst of three.
    const listings: number[] = [];
    for (let run = 0; run < 3; run += 1) {
      const listed = performance.now();
      const suggestions = await admin.send('get', path(`/assignments/recommendations?date=${DATE}`));
      listings.push(performance.now() - listed);
      expect(suggestions.status).toBe(200);
      expect(RecommendationList.parse(suggestions.body).services[0]!.unavailable).toBe(false);
    }
    const worstListing = Math.max(...listings);
    console.warn(`recommendations, 150 reservations: worst ${worstListing.toFixed(1)} ms over ${listings.length} runs`);
    expect(worstListing, `recommendations took ${worstListing.toFixed(1)} ms`).toBeLessThan(RECOMMENDATIONS_MS);

    const started = performance.now();
    const applied = await admin.send('post', path('/assignments/plan/apply'), applyBody(plan!), {
      headers: idempotency(),
    });
    const applyMs = performance.now() - started;
    console.warn(`apply, 150 moves in one transaction: ${applyMs.toFixed(1)} ms`);
    expect(applied.status, JSON.stringify(applied.body).slice(0, 500)).toBe(200);
    expect(ApplyPlanResult.parse(applied.body).applied).toBe(150);
  }, 120_000);
});
