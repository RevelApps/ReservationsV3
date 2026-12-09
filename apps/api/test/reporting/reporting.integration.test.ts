import type { INestApplication } from '@nestjs/common';
import { LocationReport, OrganisationReport, ReservationResult } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { errorOf } from '../support/auth-client';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { book, reload, tableSeat } from '../optimizer/optimizer-setup';
import { secondLocation } from './reporting-setup';

// Block B21a — reports (REP-001..004; register DR-88), over HTTP on the real
// database, with the prototype's definitions: every denominator in the
// answer, cancelled and no-show bookings never in occupancy (acceptance 1),
// revenue figures never estimated (acceptance 2), the cross-location report
// on the organisation route (acceptance 5).
// The restaurant (capacity-setup.ts): Kamer K1, K2 (4 seats), Serre S1, S2 (2);
// dinner 17:00–22:00 every day. The clock stands on Thursday 24 September
// 2026, 19:32 local.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
let second: Awaited<ReturnType<typeof secondLocation>>;
const clock = new FakeClock(new Date('2026-09-24T17:32:00.000Z'));
const TODAY = '2026-09-24';
const MONDAY = '2026-09-28';

const report = async (from: string, to: string) => {
  const res = await r.admin.send('get', r.path(`/reports/summary?from=${from}&to=${to}`));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return LocationReport.parse(res.body);
};
const post = (path: string, body: object) => r.admin.send('post', r.path(path), body, { headers: idempotency() });

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'reports-a');
  second = await secondLocation(r, 'reports-a-amersfoort');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('a future day: bookings, a cancellation and planned occupancy (REP-001, REP-002)', () => {
  it('a cancelled reservation does not count toward occupancy (acceptance 1)', async () => {
    await book(r, { date: MONDAY, time: '18:00', partySize: 4, seat: tableSeat(r.k1) });
    await book(r, { date: MONDAY, time: '20:00', partySize: 4, seat: tableSeat(r.k1) });
    const cancelled = await book(r, { date: MONDAY, time: '19:00', partySize: 2, seat: tableSeat(r.s1) });
    const before = await report(MONDAY, MONDAY);
    expect((await post(`/reservations/${cancelled.id}/cancel`, { version: cancelled.version })).status).toBe(200);
    const after = await report(MONDAY, MONDAY);

    expect(after.figures.booked).toBe(3);
    expect(after.figures.cancellations).toEqual({ count: 1, of: 3, rate: 0.3333 });
    expect(before.figures.occupancy.plannedSeatHours - after.figures.occupancy.plannedSeatHours).toBeCloseTo(
      (2 * cancelled.durationMinutes) / 60,
      2,
    );
    const { plannedSeatHours, availableSeatHours, rate } = after.figures.occupancy;
    expect(availableSeatHours).toBeGreaterThan(0);
    expect(rate).toBeCloseTo(plannedSeatHours / availableSeatHours, 3);
    // Nobody arrived yet on a future day; nothing is settled.
    expect(after.figures).toMatchObject({ arrived: 0, guests: 0, noShows: { count: 0, of: 0, rate: null } });
  });

  it('the day and its service: reservations, guests, occupancy and table turns', async () => {
    const { days } = await report(MONDAY, MONDAY);
    expect(days).toHaveLength(1);
    expect(days[0]).toMatchObject({ date: MONDAY, booked: 3, expectedGuests: 8, guests: 0, cancellations: 1 });
    const [diner] = days[0]!.services;
    expect(diner).toMatchObject({ serviceId: r.dinnerIds[1], name: 'Diner', reservations: 2, guests: 8, turns: 2 });
  });
});

describe('today: arrivals, a no-show, stay and repeat visits (REP-001, REP-003)', () => {
  it('only arrived visits count as guests; no-shows over settled bookings; a measured stay', async () => {
    const anna = await book(r, {
      date: TODAY,
      time: '18:00',
      partySize: 2,
      seat: tableSeat(r.s1),
      source: 'phone',
      guest: { name: 'Anna Repeat', email: 'anna.repeat@example.nl' },
    });
    for (const visitStatus of ['seated', 'done'] as const) {
      const current = await reload(r, anna.id);
      expect((await post(`/reservations/${anna.id}/visit`, { visitStatus, version: current.version })).status).toBe(
        200,
      );
    }
    // The visit was measured from 18:00 to 19:30.
    await owner.query(
      `UPDATE reservation SET seated_at = '2026-09-24T16:00:00Z', left_at = '2026-09-24T17:30:00Z' WHERE id = $1`,
      [anna.id],
    );
    const missed = await book(r, { date: TODAY, time: '18:30', partySize: 3, seat: tableSeat(r.k2) });
    expect((await post(`/reservations/${missed.id}/no-show`, { version: missed.version })).status).toBe(200);
    await book(r, { date: TODAY, time: '21:00', partySize: 2, seat: tableSeat(r.s2) }); // still to come

    const today = await report(TODAY, TODAY);
    expect(today.figures).toMatchObject({
      booked: 3,
      arrived: 1,
      guests: 2,
      noShows: { count: 1, of: 2, rate: 0.5 },
      stay: { minutes: 90, source: 'measured', measuredVisits: 1 },
      averagePartySize: 2,
    });
    // FEAT-024 P12: with the arrived guests per source and the no-show guests.
    expect(today.sources).toEqual([{ source: 'phone', reservations: 1, guests: 2 }]);
    expect(today.noShowGuests).toBe(3); // the missed party of 3
    expect(today.arrivals.map((slot) => slot.time)).toEqual(['18:00', '21:00']);
    expect(today.guestsPerWeekday[3]).toBe(4); // Thursday: the live parties of 2 and 2
  });

  it('a guest with a profile who arrived twice is a repeat visitor', async () => {
    const again = await book(r, {
      date: TODAY,
      time: '19:00',
      partySize: 2,
      seat: tableSeat(r.k1),
      guest: { name: 'Anna Repeat', email: 'anna.repeat@example.nl' },
    });
    expect(
      (await post(`/reservations/${again.id}/visit`, { visitStatus: 'arrived', version: again.version })).status,
    ).toBe(200);
    const today = await report(TODAY, TODAY);
    expect(today.figures.repeat).toEqual({ count: 1, of: 1, rate: 1 });
  });
});

describe('revenue and validation', () => {
  it('no revenue figure is shown or estimated (acceptance 2)', async () => {
    const res = await r.admin.send('get', r.path(`/reports/summary?from=${TODAY}&to=${MONDAY}`));
    expect(JSON.stringify(res.body)).not.toMatch(/revpash|revenue|spend|amount/i);
  });

  it('a period ending before it starts, or longer than 366 days, is refused', async () => {
    const reversed = await r.admin.send('get', r.path(`/reports/summary?from=${MONDAY}&to=${TODAY}`));
    expect(reversed.status).toBe(422);
    expect(errorOf(reversed).code).toBe('VALIDATION_FAILED');
    expect((await r.admin.send('get', r.path('/reports/summary?from=2025-01-01&to=2026-01-02'))).status).toBe(422);
    expect((await r.admin.send('get', r.path('/reports/summary?from=2025-01-01&to=2026-01-01'))).status).toBe(200);
  });

  it('a period without reservations answers no rates rather than zero', async () => {
    const empty = await report('2027-03-01', '2027-03-01');
    expect(empty.figures).toMatchObject({ booked: 0, arrived: 0, averagePartySize: null, repeat: { rate: null } });
    expect(empty.figures.occupancy.rate).toBe(0);
  });
});

describe('the cross-location report (REP-004)', () => {
  it('every location side by side, and the organisation as a whole; a guest counts across locations', async () => {
    const res = await r.admin.send(
      'post',
      second.path('/reservations'),
      {
        date: TODAY,
        time: '18:00',
        partySize: 4,
        channel: 'counter',
        seat: { type: 'table', id: second.table.id },
        guest: { name: 'Bas Elders', email: 'bas.elders@example.nl' },
      },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const bas = ReservationResult.parse(res.body).reservation;
    expect(
      (
        await r.admin.send(
          'post',
          second.path(`/reservations/${bas.id}/visit`),
          { visitStatus: 'arrived', version: bas.version },
          { headers: idempotency() },
        )
      ).status,
    ).toBe(200);

    const org = await r.admin.send('get', `/orgs/${r.scope.organisationId}/reports/summary?from=${TODAY}&to=${TODAY}`);
    expect(org.status, JSON.stringify(org.body)).toBe(200);
    const parsed = OrganisationReport.parse(org.body);
    expect(parsed.locations.map((location) => location.locationId).sort()).toEqual(
      [r.scope.locationId, second.id].sort(),
    );
    const own = parsed.locations.find((location) => location.locationId === r.scope.locationId)!;
    const other = parsed.locations.find((location) => location.locationId === second.id)!;
    expect(own.figures).toEqual((await report(TODAY, TODAY)).figures);
    expect(other.figures).toMatchObject({ booked: 1, arrived: 1, guests: 4 });
    expect(parsed.total).toMatchObject({
      booked: own.figures.booked + 1,
      arrived: own.figures.arrived + 1,
      guests: own.figures.guests + 4,
    });
    expect(parsed.total.occupancy.availableSeatHours).toBeCloseTo(
      own.figures.occupancy.availableSeatHours + other.figures.occupancy.availableSeatHours,
      1,
    );
  });
});
