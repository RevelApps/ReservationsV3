import type { INestApplication } from '@nestjs/common';
import { OrganisationReport } from '@guestit/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { book, tableSeat } from '../optimizer/optimizer-setup';

// Block B21a: reports are per tenant (three locks). Another organisation's
// location or organisation named in a URL is 404; the cross-location report
// lists only the caller's own locations and counts only their reservations.

let tdb: TestDatabase;
let app: INestApplication;
let a: Restaurant;
let b: Restaurant;
const DATE = '2026-09-28';
const RANGE = `from=${DATE}&to=${DATE}`;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({
    url: tdb.appUrl,
    memberships: false,
    clock: new FakeClock(new Date('2026-09-24T10:00:00Z')),
  });
  a = await restaurant(app, 'reports-iso-a');
  b = await restaurant(app, 'reports-iso-b');
  await book(a, { date: DATE, time: '19:00', partySize: 4, seat: tableSeat(a.k1) });
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

describe('report isolation', () => {
  it("another organisation's location and organisation are 404", async () => {
    const foreignLocation = `/orgs/${a.scope.organisationId}/locations/${a.scope.locationId}/reports/summary?${RANGE}`;
    expect((await b.admin.send('get', foreignLocation)).status).toBe(404);
    expect((await b.admin.send('get', `/orgs/${a.scope.organisationId}/reports/summary?${RANGE}`)).status).toBe(404);
    // Its own organisation with another organisation's location id in its path.
    const mixed = `/orgs/${b.scope.organisationId}/locations/${a.scope.locationId}/reports/summary?${RANGE}`;
    expect((await b.admin.send('get', mixed)).status).toBe(404);
  });

  it('the cross-location report holds only the caller’s own locations and reservations', async () => {
    const res = await b.admin.send('get', `/orgs/${b.scope.organisationId}/reports/summary?${RANGE}`);
    expect(res.status).toBe(200);
    const report = OrganisationReport.parse(res.body);
    expect(report.locations.map((location) => location.locationId)).toEqual([b.scope.locationId]);
    expect(report.total.booked).toBe(0);
  });
});
