import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff } from '../support/auth-client';
import { grant, signIn } from '../support/authz';
import { FakeClock, onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B22a acceptance 8: settings load within 300 ms (p95), through the whole
// HTTP pipeline. A busy location: 30 offers (10 of HQ), the 14 default phases,
// 60 attributes, and 2,000 reservations that carry offers, phases and
// attributes, so every usage count has rows to count.

const BUDGET_MS = 300;
let tdb: TestDatabase;
let app: INestApplication;
let path: (suffix: string) => string;
let orgPath: (suffix: string) => string;
let admin: Awaited<ReturnType<typeof signIn>>;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({
    url: tdb.appUrl,
    memberships: false,
    clock: new FakeClock(new Date('2026-09-20T10:00:00.000Z')),
  });
  const org = await services(app).onboarding.createOrganisation(onboardingCommand('settings-perf'));
  path = (suffix) => `/orgs/${org.organisationId}/locations/${org.locationId}${suffix}`;
  orgPath = (suffix) => `/orgs/${org.organisationId}${suffix}`;
  const user = await createStaff(app);
  await grant(app, user.id, { organisationId: org.organisationId }, 'organisation_admin');
  admin = await signIn(app, user.email);
  const owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  const params = [org.organisationId, org.locationId];
  await owner.query(
    `INSERT INTO offer (organisation_id, location_id, name, description, weekdays, min_party)
     SELECT $1, CASE WHEN i <= 10 THEN NULL ELSE $2::uuid END, 'Aanbod ' || i, 'Omschrijving', '{2,3,4}', 1
     FROM generate_series(1, 30) AS i`,
    params,
  );
  await owner.query(
    `INSERT INTO tag_definition (organisation_id, location_id, kind, name, colour)
     SELECT $1, $2, CASE WHEN i % 2 = 0 THEN 'reservation' ELSE 'guest' END, 'Kenmerk ' || i, '#7D7B57'
     FROM generate_series(1, 60) AS i`,
    params,
  );
  await owner.query(`INSERT INTO zone (organisation_id, location_id, name) VALUES ($1, $2, 'Zaal')`, params);
  await owner.query(
    `INSERT INTO reservation (organisation_id, location_id, start_at, business_date, time_zone, duration_min,
                              party_size, zone_id, booking_status, channel, source, guest_name, tags, offer_id, phase_id)
     SELECT $1, $2, (('2026-10-01'::date + (i % 60)) + time '18:00') AT TIME ZONE 'Europe/Amsterdam',
            '2026-10-01'::date + (i % 60), 'Europe/Amsterdam', 90, 2,
            (SELECT id FROM zone WHERE location_id = $2), 'confirmed', 'counter', 'phone', 'Gast ' || i,
            ARRAY['Kenmerk ' || (2 * (1 + i % 30))],
            (SELECT id FROM offer WHERE organisation_id = $1 ORDER BY name OFFSET (i % 30) LIMIT 1),
            (SELECT id FROM reservation_phase WHERE location_id = $2 ORDER BY position OFFSET (i % 14) LIMIT 1)
     FROM generate_series(1, 2000) AS i`,
    params,
  );
  await owner.end();
}, 300_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

const p95 = (samples: number[]) => [...samples].sort((x, y) => x - y)[Math.ceil(samples.length * 0.95) - 1]!;

describe('settings performance (acceptance 8)', () => {
  it.each([
    ['HQ settings', () => orgPath('/settings')],
    ['HQ offers', () => orgPath('/offers')],
    ['location settings', () => path('/settings')],
    ['location offers', () => path('/offers')],
    ['phases', () => path('/phases')],
    ['reservation attributes', () => path('/tags?kind=reservation')],
  ])(`%s load in under ${BUDGET_MS} ms (p95)`, async (name, url) => {
    const samples: number[] = [];
    for (let i = 0; i < 30; i += 1) {
      const started = performance.now();
      const res = await admin.send('get', url());
      samples.push(performance.now() - started);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
    }
    const worst = p95(samples);
    console.warn(`${name} p95 ${worst.toFixed(1)} ms over ${samples.length} loads`);
    expect(worst).toBeLessThan(BUDGET_MS);
  });
});
