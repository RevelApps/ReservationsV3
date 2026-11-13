import type { INestApplication } from '@nestjs/common';
import { GuestPage } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff } from '../support/auth-client';
import { grant, signIn } from '../support/authz';
import { onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B08 acceptance 7: guest search answers within 300 ms (p95) at 50,000
// guests of one organisation — measured through the API (guard, session,
// permission check, query and serialisation), next to a second organisation
// with its own 10,000 guests.

const GUESTS = 50_000;
const BUDGET_P95_MS = 300;

let tdb: TestDatabase;
let app: INestApplication;
let org: { organisationId: string };
let admin: Awaited<ReturnType<typeof signIn>>;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false });
  const { onboarding } = services(app);
  org = await onboarding.createOrganisation(onboardingCommand('guests-perf'));
  const neighbour = await onboarding.createOrganisation(onboardingCommand('guests-perf-b'));
  const owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  const fill = (organisationId: string, count: number) =>
    owner.query(
      `INSERT INTO guest (organisation_id, name, email, phone, tags, last_activity_at)
       SELECT $1,
              (ARRAY['Jan','Anna','Pieter','Sanne','Daan','Emma','Lucas','Julia','Sem','Tess'])[1 + i % 10]
                || ' ' || (ARRAY['de Vries','Jansen','Bakker','Visser','Smit','Meijer','de Boer','Mulder','Bos','Peters'])[1 + (i / 10) % 10]
                || ' ' || i,
              CASE WHEN i % 5 <> 0 THEN 'gast' || i || '@example.test' END,
              CASE WHEN i % 3 <> 0 THEN '+316' || lpad((10000000 + i)::text, 8, '0') END,
              CASE WHEN i % 7 = 0 THEN ARRAY['vip'] ELSE '{}' END,
              now() - (i % 1000) * interval '1 day'
       FROM generate_series(1, $2) AS i`,
      [organisationId, count],
    );
  await fill(org.organisationId, GUESTS);
  await fill(neighbour.organisationId, 10_000);
  await owner.query('ANALYZE guest');
  await owner.end();
  const user = await createStaff(app);
  await grant(app, user.id, { organisationId: org.organisationId }, 'organisation_admin');
  admin = await signIn(app, user.email);
}, 300_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

function p95(samples: number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * 0.95) - 1]!;
}

describe(`guest search at ${GUESTS} guests (acceptance 7)`, () => {
  it(`answers within ${BUDGET_P95_MS} ms at the 95th percentile`, async () => {
    const queries = [
      '',
      'q=jansen',
      'q=anna%20de',
      'q=sanne%20bos%2012',
      'q=gast4711',
      'q=gast12345%40example',
      'q=10049999',
      'q=0612',
      'q=zzz-niemand',
      'limit=100',
    ];
    // Warm up connections and plans.
    for (const query of queries) await admin.send('get', `/orgs/${org.organisationId}/guests?${query}`);

    const samples: number[] = [];
    let cursor: string | null = null;
    for (let round = 0; round < 10; round += 1) {
      for (const query of queries) {
        const started = performance.now();
        const res = await admin.send('get', `/orgs/${org.organisationId}/guests?${query}`);
        samples.push(performance.now() - started);
        expect(res.status, query).toBe(200);
      }
      // A deep page through the cursor.
      const started = performance.now();
      const res = await admin.send(
        'get',
        `/orgs/${org.organisationId}/guests?limit=50${cursor ? `&cursor=${cursor}` : ''}`,
      );
      samples.push(performance.now() - started);
      cursor = GuestPage.parse(res.body).nextCursor;
    }
    const result = p95(samples);
    console.warn(`guest search p95 = ${result.toFixed(1)} ms over ${samples.length} requests at ${GUESTS} guests`);
    expect(result).toBeLessThan(BUDGET_P95_MS);
  }, 120_000);

  it('finds the right guests at that size', async () => {
    const page = GuestPage.parse((await admin.send('get', `/orgs/${org.organisationId}/guests?q=gast4711%40`)).body);
    expect(page.items.map((g) => g.email)).toEqual(['gast4711@example.test']);
  });
});
