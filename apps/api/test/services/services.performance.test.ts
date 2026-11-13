import type { INestApplication } from '@nestjs/common';
import { OperationalDay } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff } from '../support/auth-client';
import { grant, signIn } from '../support/authz';
import { onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B09 acceptance 8: GET /operational-day answers within 200 ms (p95) —
// measured through the API (guard, session, permission check, queries, rules
// and serialisation) for a busy configuration: four services every weekday,
// a year of date exceptions, archived services, and 200 neighbouring
// locations of other organisations with their own configuration.

const BUDGET_P95_MS = 200;
const NEIGHBOURS = 200;

let tdb: TestDatabase;
let app: INestApplication;
let org: { organisationId: string; locationId: string };
let admin: Awaited<ReturnType<typeof signIn>>;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false });
  const { onboarding } = services(app);
  org = await onboarding.createOrganisation(onboardingCommand('services-perf'));
  const owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  const locations = [org];
  for (let i = 0; i < NEIGHBOURS; i += 1) {
    locations.push(await onboarding.createOrganisation(onboardingCommand(`services-perf-n${i}`)));
  }
  for (const location of locations) {
    // Four services per weekday (breakfast, lunch, dinner, late until 01:00) and two archived ones.
    await owner.query(
      `INSERT INTO service (organisation_id, location_id, weekday, name, start_time, end_time, capacity_mode, capacity_value, archived_at)
       SELECT $1, $2, d, s.name, s.st::time, s.et::time, s.mode, s.value, s.archived
       FROM generate_series(1, 7) AS d,
            (VALUES ('Ontbijt', '08:00', '10:30', 'inherit', NULL::int, NULL::timestamptz),
                    ('Lunch', '12:00', '15:00', 'own', 40, NULL),
                    ('Diner', '17:00', '22:00', 'own', 80, NULL),
                    ('Laat', '22:00', '01:00', 'unlimited', NULL, NULL),
                    ('Oud', '18:00', '21:00', 'inherit', NULL, now()),
                    ('Ouder', '11:00', '14:00', 'inherit', NULL, now())) AS s(name, st, et, mode, value, archived)`,
      [location.organisationId, location.locationId],
    );
    await owner.query(
      `INSERT INTO service_channel_policy (service_id, channel, organisation_id, location_id, mode, start_time, end_time)
       SELECT s.id, c.channel, s.organisation_id, s.location_id,
              CASE WHEN c.channel = 'online' THEN 'own' ELSE 'inherit' END,
              CASE WHEN c.channel = 'online' THEN s.start_time END,
              CASE WHEN c.channel = 'online' THEN s.end_time - interval '30 minutes' END
       FROM service s, (VALUES ('online'), ('counter')) AS c(channel)
       WHERE s.location_id = $1`,
      [location.locationId],
    );
    // A year of exceptions: an amend every Tuesday, a closing every 10 days.
    await owner.query(
      `INSERT INTO service_exception (organisation_id, location_id, kind, date_from, date_to, applies_online, applies_counter, reason)
       SELECT $1, $2, CASE WHEN i % 10 = 0 THEN 'close' ELSE 'amend' END,
              date '2026-01-06' + i * 7 % 365, date '2026-01-06' + i * 7 % 365 + (i % 3),
              true, i % 2 = 0, 'Testuitzondering ' || i
       FROM generate_series(0, 60) AS i`,
      [location.organisationId, location.locationId],
    );
    await owner.query(
      `INSERT INTO service_exception_shift (exception_id, service_id, organisation_id, location_id, mode, start_time, end_time)
       SELECT e.id, s.id, e.organisation_id, e.location_id,
              CASE WHEN s.name = 'Diner' THEN 'override' ELSE 'inherit' END,
              CASE WHEN s.name = 'Diner' THEN time '18:00' END,
              CASE WHEN s.name = 'Diner' THEN time '21:00' END
       FROM service_exception e
       JOIN service s ON s.location_id = e.location_id AND s.weekday = extract(isodow FROM e.date_from)
       WHERE e.location_id = $1 AND e.kind = 'amend' AND s.archived_at IS NULL`,
      [location.locationId],
    );
  }
  await owner.query(
    'ANALYZE service; ANALYZE service_channel_policy; ANALYZE service_exception; ANALYZE service_exception_shift',
  );
  await owner.end();
  const user = await createStaff(app);
  await grant(app, user.id, { organisationId: org.organisationId }, 'organisation_admin');
  admin = await signIn(app, user.email);
}, 600_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

function p95(samples: number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * 0.95) - 1]!;
}

describe('GET /operational-day (acceptance 8)', () => {
  it(`answers within ${BUDGET_P95_MS} ms at the 95th percentile`, async () => {
    const path = `/orgs/${org.organisationId}/locations/${org.locationId}/operational-day`;
    const dates = Array.from({ length: 40 }, (_, i) => {
      const d = new Date(Date.UTC(2026, 0, 6 + i * 9));
      return d.toISOString().slice(0, 10);
    });
    dates.push('2026-03-29', '2026-10-25');
    for (const date of dates.slice(0, 5)) await admin.send('get', `${path}?businessDate=${date}`);
    const samples: number[] = [];
    for (let round = 0; round < 3; round += 1) {
      for (const date of [...dates, undefined]) {
        const started = performance.now();
        const res = await admin.send('get', date ? `${path}?businessDate=${date}` : path);
        samples.push(performance.now() - started);
        expect(res.status, date).toBe(200);
        const day = OperationalDay.parse(res.body);
        expect(day.services).toHaveLength(4);
      }
    }
    const measured = p95(samples);
    console.warn(`operational-day p95 ${measured.toFixed(1)} ms over ${samples.length} requests`);
    expect(measured).toBeLessThan(BUDGET_P95_MS);
  });
});
