import type { INestApplication } from '@nestjs/common';
import { Reservation, ReservationResult } from '@guestit/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';

// Block B18 acceptance 5: a table is changed only by an audited staff action
// with the permission. The real permission matrix: Floor Staff and Read Only
// may read (and see the walk-in options) but not list valid seats, lock or
// seat a walk-in; a Host may do all three. Every change needs an
// Idempotency-Key and the CSRF token.

let tdb: TestDatabase;
let app: INestApplication;
let r: Restaurant;
type Who = 'floor' | 'readOnly' | 'host' | 'manager';
const people = {} as Record<Who, Awaited<ReturnType<typeof signIn>>>;
const clock = new FakeClock(new Date('2026-09-24T17:32:00.000Z'));
let booked: Reservation;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'assign-sec');
  for (const [who, role] of [
    ['floor', 'floor_staff'],
    ['readOnly', 'read_only'],
    ['host', 'host'],
    ['manager', 'location_manager'],
  ] as const) {
    const user = await createStaff(app);
    await grant(app, user.id, r.scope, role);
    people[who] = await signIn(app, user.email);
  }
  const res = await r.admin.send(
    'post',
    r.path('/reservations'),
    { date: '2026-09-28', time: '19:00', partySize: 2, channel: 'counter', seat: { type: 'table', id: r.k1.id } },
    { headers: idempotency() },
  );
  booked = ReservationResult.parse(res.body).reservation;
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

const call = (who: Who, method: 'get' | 'post', path: string, body?: object) =>
  method === 'get'
    ? people[who].send('get', r.path(path))
    : people[who].send('post', r.path(path), body ?? {}, { headers: idempotency() });

describe('permissions (acceptance 5)', () => {
  it.each(['floor', 'readOnly'] as const)('%s: valid seats, lock, unlock and walk-ins are 403', async (who) => {
    for (const [path, body] of [
      ['/assignments/feasible', { reservationId: booked.id }],
      [`/assignments/${booked.assignment!.id}/lock`, { version: booked.version }],
      [`/assignments/${booked.assignment!.id}/unlock`, { version: booked.version }],
      ['/walk-ins', { partySize: 2 }],
    ] as const) {
      const res = await call(who, 'post', path, body);
      expect(res.status, `${who} ${path}`).toBe(403);
      expect(errorOf(res).code).toBe('FORBIDDEN');
    }
    expect((await call(who, 'get', '/walk-ins/options?partySize=2')).status).toBe(200);
    expect(await r.reservations.get(r.scope, booked.id)).toMatchObject({ version: booked.version, seatId: r.k1.id });
  });

  it('a Host lists valid seats and seats a walk-in; locking is an advanced option (DR-202)', async () => {
    expect((await call('host', 'post', '/assignments/feasible', { reservationId: booked.id })).status).toBe(200);
    const lock = `/assignments/${booked.assignment!.id}/lock`;
    expect((await call('host', 'post', lock, { version: booked.version })).status).toBe(403);
    const locked = await call('manager', 'post', lock, { version: booked.version });
    expect(locked.status, JSON.stringify(locked.body)).toBe(200);
    const unlock = `/assignments/${booked.assignment!.id}/unlock`;
    const { version } = Reservation.parse(locked.body);
    expect((await call('host', 'post', unlock, { version })).status).toBe(403);
    expect((await call('manager', 'post', unlock, { version })).status).toBe(200);
    expect((await call('host', 'post', '/walk-ins', { partySize: 2 })).status).toBe(201);
  });
});

describe('every change needs an Idempotency-Key and the CSRF token', () => {
  it('without the key: 400; without CSRF: 403; signed out: 401', async () => {
    const path = r.path(`/assignments/${booked.assignment!.id}/lock`);
    const noKey = await r.admin.send('post', path, { version: booked.version });
    expect(noKey.status).toBe(400);
    expect(errorOf(noKey).code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    const noCsrf = await r.admin.send(
      'post',
      r.path('/walk-ins'),
      { partySize: 2 },
      { csrf: null, headers: idempotency() },
    );
    expect(noCsrf.status).toBe(403);
    expect(errorOf(noCsrf).code).toBe('CSRF_INVALID');
    const anonymous = await (
      await import('supertest')
    )
      .default(app.getHttpServer())
      .get(r.path('/walk-ins/options?partySize=2'));
    expect(anonymous.status).toBe(401);
  });
});
