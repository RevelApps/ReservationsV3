import type { INestApplication } from '@nestjs/common';
import { Floor } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff } from '../support/auth-client';
import { grant, signIn } from '../support/authz';
import { onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B10 acceptance 6: loading the floor model answers within 100 ms
// (p95), measured through the API, for a large restaurant (6 zones, 150
// tables, 60 combinations, a year of blocks) next to 200 other locations with
// their own floors.

const BUDGET_P95_MS = 100;
const NEIGHBOURS = 200;

let tdb: TestDatabase;
let app: INestApplication;
let org: { organisationId: string; locationId: string };
let admin: Awaited<ReturnType<typeof signIn>>;

async function fill(owner: Client, location: { organisationId: string; locationId: string }, scale: number) {
  await owner.query(
    `INSERT INTO zone (organisation_id, location_id, name, priority, overbook_pct)
     SELECT $1, $2, 'Zone ' || z, z, z * 5 FROM generate_series(1, 6) AS z`,
    [location.organisationId, location.locationId],
  );
  await owner.query(
    `INSERT INTO floor_table (organisation_id, location_id, zone_id, label, seats, min_party, shape, attributes, archived_at)
     SELECT z.organisation_id, z.location_id, z.id, 'T' || z.priority || '-' || t, 2 + (t % 4) * 2, 1,
            (ARRAY['round','square','rectangle'])[1 + t % 3],
            CASE WHEN t % 7 = 0 THEN ARRAY['wheelchair'] WHEN t % 5 = 0 THEN ARRAY['window'] ELSE '{}' END,
            CASE WHEN t % 25 = 0 THEN now() END
     FROM zone z, generate_series(1, $2::int) AS t WHERE z.location_id = $1`,
    [location.locationId, scale],
  );
  await owner.query(
    `WITH pairs AS (
       SELECT t.organisation_id, t.location_id, t.zone_id, t.id AS a,
              lead(t.id) OVER (PARTITION BY t.zone_id ORDER BY t.label) AS b,
              row_number() OVER (PARTITION BY t.zone_id ORDER BY t.label) AS n
       FROM floor_table t WHERE t.location_id = $1 AND t.archived_at IS NULL
     ), chosen AS (SELECT * FROM pairs WHERE b IS NOT NULL AND n % 2 = 1 AND n <= 20),
     combos AS (
       INSERT INTO table_combination (organisation_id, location_id, zone_id, name, seats)
       SELECT organisation_id, location_id, zone_id, 'C-' || a, 8 FROM chosen
       RETURNING id, organisation_id, location_id, zone_id, name
     )
     INSERT INTO combination_table (combination_id, table_id, organisation_id, location_id, zone_id)
     SELECT c.id, x.t, c.organisation_id, c.location_id, c.zone_id
     FROM combos c JOIN chosen ch ON c.name = 'C-' || ch.a, LATERAL (VALUES (ch.a), (ch.b)) AS x(t)`,
    [location.locationId],
  );
  await owner.query(
    `INSERT INTO table_block (organisation_id, location_id, table_id, starts_at, ends_at, reason)
     SELECT t.organisation_id, t.location_id, t.id,
            timestamptz '2026-01-01 16:00+00' + (d * interval '1 day'),
            timestamptz '2026-01-01 16:00+00' + (d * interval '1 day') + interval '3 hours', 'maintenance'
     FROM (SELECT * FROM floor_table WHERE location_id = $1 ORDER BY label LIMIT 10) t, generate_series(0, 364, 3) AS d`,
    [location.locationId],
  );
}

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false });
  const { onboarding } = services(app);
  org = await onboarding.createOrganisation(onboardingCommand('floor-perf'));
  const owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  await fill(owner, org, 25);
  for (let i = 0; i < NEIGHBOURS; i += 1) {
    await fill(owner, await onboarding.createOrganisation(onboardingCommand(`floor-perf-n${i}`)), 8);
  }
  await owner.query(
    'ANALYZE zone; ANALYZE floor_table; ANALYZE table_combination; ANALYZE combination_table; ANALYZE table_block',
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

describe('GET /floor (acceptance 6)', () => {
  it(`answers within ${BUDGET_P95_MS} ms at the 95th percentile`, async () => {
    const path = `/orgs/${org.organisationId}/locations/${org.locationId}/floor`;
    const dates = Array.from({ length: 30 }, (_, i) =>
      new Date(Date.UTC(2026, 0, 1 + i * 12)).toISOString().slice(0, 10),
    );
    for (const date of dates.slice(0, 5)) await admin.send('get', `${path}?date=${date}`);
    const samples: number[] = [];
    for (let round = 0; round < 3; round += 1) {
      for (const query of [...dates.map((d) => `?date=${d}`), '', '?includeArchived=true']) {
        const started = performance.now();
        const res = await admin.send('get', `${path}${query}`);
        samples.push(performance.now() - started);
        expect(res.status, query).toBe(200);
        const floor = Floor.parse(res.body);
        expect(floor.zones).toHaveLength(6);
        expect(floor.tables.length).toBeGreaterThanOrEqual(144);
      }
    }
    const measured = p95(samples);
    console.warn(`floor p95 ${measured.toFixed(1)} ms over ${samples.length} requests`);
    expect(measured).toBeLessThan(BUDGET_P95_MS);
  });
});
