import type { INestApplication } from '@nestjs/common';
import { Reservation, ReservationResult } from '@guestit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';

// ZC item 2 (Codex finding 4): POST /reservations/{id}/option is a staff write
// like any other: reservation.modify, the CSRF header, a session; without any
// of them nothing changes.

let tdb: TestDatabase;
let app: INestApplication;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-20T10:00:00.000Z'));

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'res-option-sec');
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

describe('the option route is guarded (ZC item 2)', () => {
  it('read-only staff get 403, a missing CSRF header 403, no session 401; the reservation stays as it was', async () => {
    const made = ReservationResult.parse(
      (
        await r.admin.send(
          'post',
          r.path('/reservations'),
          { date: '2026-09-24', time: '19:00', partySize: 2, channel: 'counter', seat: { type: 'table', id: r.k1.id } },
          { headers: idempotency() },
        )
      ).body,
    ).reservation;
    const body = { until: '2026-09-23T10:00:00.000Z', version: made.version };
    const path = r.path(`/reservations/${made.id}/option`);

    const user = await createStaff(app);
    await grant(app, user.id, r.scope, 'read_only');
    const reader = await signIn(app, user.email);
    const forbidden = await reader.send('post', path, body, { headers: idempotency() });
    expect(forbidden.status).toBe(403);

    const noCsrf = await r.admin.send('post', path, body, { csrf: null, headers: idempotency() });
    expect(noCsrf.status).toBe(403);
    expect(errorOf(noCsrf).code).toBe('CSRF_INVALID');

    const anonymous = await request(app.getHttpServer()).post(path).set(idempotency()).send(body);
    expect(anonymous.status).toBe(401);

    const still = Reservation.parse((await r.admin.send('get', r.path(`/reservations/${made.id}`))).body);
    expect(still).toMatchObject({ version: made.version, optionUntil: null });
  });
});
