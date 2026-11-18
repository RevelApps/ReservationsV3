import type { INestApplication } from '@nestjs/common';
import { Predictions } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { book, tableSeat } from '../optimizer/optimizer-setup';
import { insertHistory } from './prediction-history';

// Block B21b: predictions and KPIs are per tenant (three locks), and the
// baselines use only the organisation's own data (decision B12): another
// organisation's history never shapes a prediction, and another
// organisation's location in a URL is 404.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let a: Restaurant;
let b: Restaurant;
const DATE = '2026-09-28';

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({
    url: tdb.appUrl,
    memberships: false,
    clock: new FakeClock(new Date('2026-09-24T10:00:00Z')),
  });
  a = await restaurant(app, 'pred-iso-a');
  b = await restaurant(app, 'pred-iso-b');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  // A rich history at A only: 30 Monday visits of two.
  const mondays = ['2026-09-21', '2026-09-14', '2026-09-07', '2026-08-31', '2026-08-24'];
  const mondaysBefore = ['2026-08-17', '2026-08-10', '2026-08-03', '2026-07-27', '2026-07-20'];
  await insertHistory(
    owner,
    a.scope,
    [...mondays, ...mondaysBefore].flatMap((date) =>
      [1, 2, 3].map(() => ({ date, time: '19:00', partySize: 2, stayMinutes: 70 })),
    ),
  );
  await book(b, { date: DATE, time: '19:00', seat: tableSeat(b.s1) });
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('prediction isolation', () => {
  it("another organisation's location is 404 for predictions and KPIs", async () => {
    for (const suffix of [`/predictions?date=${DATE}`, `/reports/optimizer?from=${DATE}&to=${DATE}`]) {
      expect((await b.admin.send('get', a.path(suffix))).status, suffix).toBe(404);
      const mixed = `/orgs/${b.scope.organisationId}/locations/${a.scope.locationId}${suffix}`;
      expect((await b.admin.send('get', mixed)).status, mixed).toBe(404);
    }
  });

  it("B's predictions use B's history only: A's 30 stays never shape them", async () => {
    const res = await b.admin.send('get', b.path(`/predictions?date=${DATE}`));
    expect(res.status).toBe(200);
    const day = Predictions.parse(res.body);
    expect(day.baseline.durations).toEqual([]);
    expect(day.reservations).toHaveLength(1);
    expect(day.reservations[0]!.duration.source).toBe('default');
    const atA = Predictions.parse((await a.admin.send('get', a.path(`/predictions?date=${DATE}`))).body);
    expect(atA.baseline.durations).toEqual([expect.objectContaining({ band: '1-2', minutes: 70, samples: 30 })]);
    expect(atA.reservations).toEqual([]);
  });
});
