import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { errorOf } from '../support/auth-client';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { booking, restaurant, type Restaurant } from '../capacity/capacity-setup';

// Block B14: availability is per location. Another tenant's availability is
// out of scope (404), and another tenant's bookings never change ours — not
// through the computation and not through the cache.

let tdb: TestDatabase;
let app: INestApplication;
let a: Restaurant;
let b: Restaurant;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({
    url: tdb.appUrl,
    memberships: false,
    clock: new FakeClock(new Date('2026-09-20T10:00:00.000Z')),
  });
  a = await restaurant(app, 'availability-iso-a');
  b = await restaurant(app, 'availability-iso-b');
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

const day = (target: Restaurant, date: string) =>
  `/orgs/${target.scope.organisationId}/locations/${target.scope.locationId}/availability?date=${date}&pax=4&channel=counter`;

describe('availability across tenants', () => {
  it("A cannot read B's availability (NOT_FOUND)", async () => {
    expect(errorOf(await a.admin.send('get', day(b, '2026-09-22'))).code).toBe('NOT_FOUND');
    const month = `/orgs/${b.scope.organisationId}/locations/${b.scope.locationId}/availability/month?month=2026-09&pax=2&channel=online`;
    expect(errorOf(await a.admin.send('get', month)).code).toBe('NOT_FOUND');
  });

  it("B's bookings never take A's times, and A's cached answer stays A's", async () => {
    const before = (await a.admin.send('get', day(a, '2026-09-29'))).body;
    expect(before.slots.map((s: { time: string }) => s.time)).toContain('19:00');
    for (const seatId of [b.k1.id, b.k2.id, b.duo.id]) {
      await b.reservations.create(b.scope, booking({ date: '2026-09-29', seatId, partySize: 4 }), {
        actorType: 'staff',
        actorId: b.adminId,
      });
    }
    const theirs = (await b.admin.send('get', day(b, '2026-09-29'))).body;
    expect(theirs.slots.map((s: { time: string }) => s.time)).not.toContain('19:00');
    const after = (await a.admin.send('get', day(a, '2026-09-29'))).body;
    expect(after.slots).toEqual(before.slots);
    expect(after.slots.map((s: { time: string }) => s.time)).toContain('19:00');
  });
});
