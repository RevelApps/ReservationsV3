import type { INestApplication } from '@nestjs/common';
import { DayStrip, ReservationResult, TodayOverview } from '@guestit/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { createStaff } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// FEAT-014 item 4, FEAT-017 — the Today screen (register DR-144, DR-154)
// against a real database: live reservations, guests and no-shows of a date,
// compared with the same weekday a week earlier (hidden without data), and
// guests at the table per half hour. The clock stands on Thursday
// 24 September 2026; Tuesdays 29 September and 6 October.

let tdb: TestDatabase;
let app: INestApplication;
let r: Restaurant;
let other: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));

const book = async (date: string, time: string, partySize: number) => {
  const res = await r.admin.send(
    'post',
    r.path('/reservations'),
    { date, time, partySize, channel: 'counter', seat: { type: 'zone', id: r.kamer.id } },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return ReservationResult.parse(res.body).reservation;
};
const today = async (query = '') => {
  const res = await r.admin.send('get', r.path(`/today${query}`));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return TodayOverview.parse(res.body);
};

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'today-a');
  other = await restaurant(app, 'today-b');
  await book('2026-09-29', '18:00', 2);
  await book('2026-09-29', '19:00', 2);
  await book('2026-10-06', '18:00', 4);
  await book('2026-10-06', '18:30', 2);
  const cancelled = await book('2026-10-06', '21:00', 3);
  const res = await r.admin.send(
    'post',
    r.path(`/reservations/${cancelled.id}/cancel`),
    { version: cancelled.version },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

describe('GET /today', () => {
  it('gives the date’s figures beside the same weekday last week (AC-4)', async () => {
    const day = await today('?date=2026-10-06');
    expect(day.date).toBe('2026-10-06');
    expect(day.comparedWith).toBe('2026-09-29');
    expect(day.figures).toMatchObject({ reservations: 2, guests: 6, noShows: 0 });
    expect(day.previous).toMatchObject({ reservations: 2, guests: 4, noShows: 0 });
    expect(day.figures.occupancy).toBeGreaterThan(0);
    expect(day.seats).toBe(12);
    expect(day.byTime[0]).toEqual({ time: '18:00', guests: 4 });
    expect(day.byTime.find((slot) => slot.time === '18:30')!.guests).toBe(6);
  });

  it('hides the comparison when the week before had no reservations', async () => {
    const day = await today('?date=2026-09-29');
    expect(day.figures.reservations).toBe(2);
    expect(day.previous).toBeNull();
  });

  it('uses the location’s today without a date', async () => {
    const day = await today();
    expect(day.date).toBe('2026-09-24');
    expect(day.figures).toEqual({ reservations: 0, guests: 0, occupancy: expect.anything() as unknown, noShows: 0 });
    expect(day.byTime).toEqual([]);
  });

  it('is open to floor staff, refuses a bad date and another organisation’s location', async () => {
    const user = await createStaff(app);
    await grant(app, user.id, r.scope, 'floor_staff');
    const floor = await signIn(app, user.email);
    expect((await floor.send('get', r.path('/today?date=2026-10-06'))).status).toBe(200);
    expect((await r.admin.send('get', r.path('/today?date=06-10-2026'))).status).toBe(422);
    expect((await r.admin.send('get', other.path('/today'))).status).toBe(404);
  });
});

describe('GET /day-strip (FEAT-017 item 3)', () => {
  it('gives fourteen days with live reservations and guests, and closed days', async () => {
    const closing = await r.admin.send(
      'post',
      r.path('/service-exceptions'),
      { kind: 'close', dateFrom: '2026-10-01', dateTo: '2026-10-01', online: true, counter: true, reason: null },
      { headers: idempotency() },
    );
    expect(closing.status, JSON.stringify(closing.body)).toBe(201);
    const res = await r.admin.send('get', r.path('/day-strip'));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const strip = DayStrip.parse(res.body);
    expect(strip.from).toBe('2026-09-24');
    expect(strip.today).toBe('2026-09-24');
    expect(strip.days).toHaveLength(14);
    expect(strip.days.at(-1)!.date).toBe('2026-10-07');
    const day = (date: string) => strip.days.find((d) => d.date === date)!;
    expect(day('2026-09-29')).toEqual({ date: '2026-09-29', reservations: 2, guests: 4, closed: false });
    // The cancelled reservation does not count.
    expect(day('2026-10-06')).toMatchObject({ reservations: 2, guests: 6 });
    expect(day('2026-10-01')).toMatchObject({ reservations: 0, closed: true });
    expect(day('2026-09-25').closed).toBe(false);

    const later = DayStrip.parse((await r.admin.send('get', r.path('/day-strip?from=2026-10-06'))).body);
    expect(later.days[0]).toMatchObject({ date: '2026-10-06', reservations: 2 });
    expect((await r.admin.send('get', r.path('/day-strip?from=6-10-2026'))).status).toBe(422);
    expect((await other.admin.send('get', r.path('/day-strip'))).status).toBe(404);
  });
});
