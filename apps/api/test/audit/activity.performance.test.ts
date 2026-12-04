import type { INestApplication } from '@nestjs/common';
import { ActivityPage, ReservationResult } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';

// FEAT-016 AC-6: the log stays fast with 100,000 entries — server-side paging,
// p95 under 300 ms through the whole HTTP pipeline. The location has 100,000
// audit events about its reservations over a year (another location in the
// same organisation another 50,000), a mix of actions, staff, guests and the
// system. Measured: the first page of 30 days, the kind filter, the text
// search, one staff member, the per-reservation history, and a deep page.

const BUDGET_MS = 300;
const ENTRIES = 100_000;
const TO = '2026-09-20';
const FROM = '2026-08-22';
let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
const reservationIds: string[] = [];

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({
    url: tdb.appUrl,
    memberships: false,
    clock: new FakeClock(new Date('2026-09-20T18:00:00.000Z')),
  });
  r = await restaurant(app, 'activity-perf');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  const tables = [r.k1, r.k2, r.s1, r.s2];
  for (let i = 0; i < 40; i += 1) {
    const res = await r.admin.send(
      'post',
      r.path('/reservations'),
      {
        date: `2026-10-${String(1 + (i % 28)).padStart(2, '0')}`,
        time: i < 28 ? '18:00' : '20:00',
        partySize: 2,
        channel: 'counter',
        seat: { type: 'table', id: tables[i % 4]!.id },
        guest: { name: `Guest ${i}` },
      },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    reservationIds.push(ReservationResult.parse(res.body).reservation.id);
  }
  const other = await owner.query<{ id: string }>(
    `INSERT INTO location (organisation_id, name, slug, public_slug, timezone, country, town)
     VALUES ($1, 'Tweede', 'tweede-perf', 'tweede-perf', 'Europe/Amsterdam', 'NL', 'Utrecht') RETURNING id`,
    [r.scope.organisationId],
  );
  // Monthly partitions for the past year (the test database starts at the migration's month).
  await owner.query("SELECT app_ensure_audit_partitions(1, date '2025-09-01')");
  const seats = tables.map((t) => t.id);
  // A year of events, newest at the clock; actions and actors in a realistic mix.
  const insert = (locationId: string, count: number) =>
    owner.query(
      `INSERT INTO audit_event (organisation_id, location_id, actor_type, actor_id, occurred_at, action,
         entity_type, entity_id, before_json, after_json)
       SELECT $1, $2,
         CASE WHEN n % 7 = 0 THEN 'guest' WHEN n % 11 = 0 THEN 'system' ELSE 'staff' END,
         CASE WHEN n % 7 = 0 OR n % 11 = 0 THEN NULL ELSE $3::uuid END,
         timestamptz '2026-09-20 18:00+00' - (n * interval '315 seconds'),
         (ARRAY['reservation.create','reservation.update','reservation.update','reservation.cancel',
                'reservation.visit','reservation.no_show'])[1 + n % 6],
         'reservation',
         ($4::uuid[])[1 + n % array_length($4::uuid[], 1)],
         CASE WHEN n % 6 IN (1, 2) THEN jsonb_build_object('seatId', ($5::text[])[1 + n % 4], 'partySize', 2) END,
         CASE WHEN n % 6 IN (1, 2) THEN jsonb_build_object('seatId', ($5::text[])[1 + (n + 1) % 4], 'partySize', 3)
              ELSE jsonb_build_object('source', 'phone') END
       FROM generate_series(1, $6::int) AS n`,
      [r.scope.organisationId, locationId, r.adminId, reservationIds, seats, count],
    );
  await insert(r.scope.locationId, ENTRIES);
  await insert(other.rows[0]!.id, ENTRIES / 2);
  await owner.query('ANALYZE audit_event');
}, 900_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

const p95 = (samples: number[]) => [...samples].sort((x, y) => x - y)[Math.ceil(samples.length * 0.95) - 1]!;

async function measure(query: string, runs = 20): Promise<{ p95: number; page: ActivityPage }> {
  const samples: number[] = [];
  let page: ActivityPage | null = null;
  for (let run = 0; run < runs; run += 1) {
    const started = performance.now();
    const res = await r.admin.send('get', r.path(`/activity?${query}`));
    samples.push(performance.now() - started);
    expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
    page = ActivityPage.parse(res.body);
  }
  return { p95: p95(samples), page: page! };
}

describe('activity log performance (FEAT-016 AC-6)', () => {
  it(`${ENTRIES.toLocaleString('en')} entries: every filter answers within ${BUDGET_MS} ms (p95)`, async () => {
    const { rows } = await owner.query<{ n: string }>('SELECT count(*) AS n FROM audit_event WHERE location_id = $1', [
      r.scope.locationId,
    ]);
    expect(Number(rows[0]!.n)).toBeGreaterThanOrEqual(ENTRIES);
    await r.admin.send('get', r.path(`/activity?from=${FROM}&to=${TO}`));

    const period = `from=${FROM}&to=${TO}`;
    const year = 'from=2025-09-21&to=2026-09-20';
    const results: Record<string, number> = {};
    const first = await measure(period);
    expect(first.page.items).toHaveLength(50);
    results['first page, 30 days'] = first.p95;
    results['a year, kind table'] = (await measure(`${year}&kind=table`)).p95;
    results['a year, kind status'] = (await measure(`${year}&kind=status`)).p95;
    results['a year, text "guest 3"'] = (await measure(`${year}&q=guest%203`)).p95;
    results['a year, text "K2"'] = (await measure(`${year}&q=K2`)).p95;
    // No match: the whole year is read, the worst case of the search.
    results['a year, text without a match'] = (await measure(`${year}&q=nobody`, 10)).p95;
    results['a year, one staff member'] = (await measure(`${year}&actor=${r.adminId}`)).p95;
    results['a year, guests'] = (await measure(`${year}&actor=guest&kind=new`)).p95;
    results['one reservation'] = (await measure(`reservation=${reservationIds[3]}&limit=50`)).p95;
    // Page 20 of the 30 days: keyset paging, no offset.
    let cursor = first.page.nextCursor;
    for (let i = 0; i < 19 && cursor; i += 1) {
      const res = await r.admin.send('get', r.path(`/activity?${period}&cursor=${encodeURIComponent(cursor)}`));
      cursor = ActivityPage.parse(res.body).nextCursor;
    }
    results['page 20'] = (await measure(`${period}&cursor=${encodeURIComponent(cursor!)}`)).p95;

    console.warn(
      `activity log, ${ENTRIES} entries: ` +
        Object.entries(results)
          .map(([name, ms]) => `${name} p95 ${ms.toFixed(1)} ms`)
          .join('; '),
    );
    for (const [name, ms] of Object.entries(results)) expect(ms, name).toBeLessThan(BUDGET_MS);
  }, 600_000);
});
