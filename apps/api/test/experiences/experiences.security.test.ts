import type { INestApplication } from '@nestjs/common';
import { type BookingExperience, PublicReservationResult, Reservation } from '@guestit/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { createStaff } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { experienceBody, guestClient, publicBooking, publishedExperience } from './experiences-setup';

// Block B32 — who may do what with Booking Experiences (FEAT-007 P10, O7;
// DR-95 b; docs/security/AUTHORIZATION-MATRIX.md):
//   - the settings need settings.modify (Location Manager yes; Floor Staff
//     and Read only no); the report needs report.read;
//   - issuing a reward is floor work (reservation.service: Floor Staff yes,
//     Read only no); correcting one needs reservation.modify;
//   - an experience is taken only on the booking page: a staff booking that
//     names one is refused (O3).

let tdb: TestDatabase;
let app: INestApplication;
let r: Restaurant;
let x: BookingExperience;
let reservation: Reservation;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const people = {} as Record<'floor' | 'readOnly' | 'manager', Awaited<ReturnType<typeof signIn>>>;

const send = (who: keyof typeof people, method: 'get' | 'post' | 'put' | 'delete', path: string, body: object = {}) =>
  method === 'get' ? people[who].send('get', path) : people[who].send(method, path, body, { headers: idempotency() });

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  process.env.PUBLIC_BOOKING_BASE_URL = 'https://reserve.test.invalid/';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'exp-sec');
  for (const [who, role] of [
    ['floor', 'floor_staff'],
    ['readOnly', 'read_only'],
    ['manager', 'location_manager'],
  ] as const) {
    const user = await createStaff(app);
    await grant(app, user.id, r.scope, role);
    people[who] = await signIn(app, user.email);
  }
  x = await publishedExperience(r);
  const res = await guestClient(app).post(
    '/public/book/pub-exp-sec/reservations',
    publicBooking({ partySize: 2, experience: { id: x.id, originalTime: '19:30' } }),
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const id = PublicReservationResult.parse(res.body).reservation.id;
  reservation = Reservation.parse((await r.admin.send('get', r.path(`/reservations/${id}`))).body);
}, 180_000);

afterAll(async () => {
  delete process.env.TRUST_PROXY;
  delete process.env.PUBLIC_BOOKING_BASE_URL;
  await app?.close();
  await tdb?.stop();
});

describe('Booking Experience permissions', () => {
  it('the settings need settings.modify', async () => {
    for (const who of ['floor', 'readOnly'] as const) {
      expect((await send(who, 'get', r.path('/booking-experiences'))).status).toBe(403);
      expect((await send(who, 'post', r.path('/booking-experiences'), experienceBody())).status).toBe(403);
      expect(
        (await send(who, 'post', r.path(`/booking-experiences/${x.id}/pause`), { version: x.version })).status,
      ).toBe(403);
      expect((await send(who, 'delete', r.path(`/booking-experiences/${x.id}`))).status).toBe(403);
    }
    expect((await send('manager', 'get', r.path('/booking-experiences'))).status).toBe(200);
    const created = await send(
      'manager',
      'post',
      r.path('/booking-experiences'),
      experienceBody({ name: 'Door manager' }),
    );
    expect(created.status).toBe(201);
  });

  it('the report needs report.read: Read only may, Floor Staff may not', async () => {
    const path = r.path('/reports/booking-experiences?from=2026-09-24&to=2026-10-24');
    expect((await send('readOnly', 'get', path)).status).toBe(200);
    expect((await send('floor', 'get', path)).status).toBe(403);
  });

  it('Floor Staff issue the reward; correcting it needs reservation.modify', async () => {
    const readOnly = await send('readOnly', 'post', r.path(`/reservations/${reservation.id}/redemptions`), {
      version: reservation.version,
    });
    expect(readOnly.status).toBe(403);
    const issued = await send('floor', 'post', r.path(`/reservations/${reservation.id}/redemptions`), {
      version: reservation.version,
    });
    expect(issued.status, JSON.stringify(issued.body)).toBe(201);
    reservation = Reservation.parse(issued.body);
    const redemption = reservation.experience!.redemptions[0]!;
    const reverse = (who: keyof typeof people) =>
      send(who, 'post', r.path(`/reservations/${reservation.id}/redemptions/${redemption.id}/reverse`), {
        version: reservation.version,
        reason: 'Correctie',
      });
    expect((await reverse('floor')).status).toBe(403);
    expect((await reverse('readOnly')).status).toBe(403);
    const corrected = await reverse('manager');
    expect(corrected.status, JSON.stringify(corrected.body)).toBe(200);
  });

  it('a staff booking cannot carry an experience: the offer exists on the booking page only (O3)', async () => {
    const res = await r.admin.send(
      'post',
      r.path('/reservations'),
      {
        date: '2026-10-02',
        time: '17:30',
        partySize: 2,
        channel: 'counter',
        seat: { type: 'zone', id: r.kamer.id },
        experience: { id: x.id, originalTime: '19:30' },
      },
      { headers: idempotency() },
    );
    expect(res.status).toBe(422);
  });
});
