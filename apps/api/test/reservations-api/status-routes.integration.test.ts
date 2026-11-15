import type { INestApplication } from '@nestjs/common';
import { IDEMPOTENT_REPLAYED_HEADER, Reservation, ReservationResult } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';

// Block B17 (human review #2, finding 1): the status routes the reservation
// domain has had since block B13 — no-show, restore and confirming a request —
// through the HTTP API, with idempotency, version checks, the capacity check
// on restore and confirm, permissions per role and scope.
//
// The restaurant (capacity-setup.ts): dinner 17:00–22:00 every day; Kamer K1,
// K2 (4 seats); Serre S1, S2 (2) and S1+S2 (4); Europe/Amsterdam.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-20T10:00:00.000Z'));

const table = (id: string) => ({ type: 'table', id });

async function book(extra: Record<string, unknown>): Promise<Reservation> {
  const res = await r.admin.send(
    'post',
    r.path('/reservations'),
    { date: '2026-10-01', time: '19:00', partySize: 2, channel: 'counter', ...extra },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return ReservationResult.parse(res.body).reservation;
}

const action = (who: Restaurant['admin'], id: string, name: string, payload: object = {}, headers = idempotency()) =>
  who.send('post', r.path(`/reservations/${id}/${name}`), payload, { headers });

async function audits(id: string, actionName: string): Promise<number> {
  const { rows } = await owner.query<{ n: string }>(
    'SELECT count(*) AS n FROM audit_event WHERE entity_id = $1 AND action = $2',
    [id, actionName],
  );
  return Number(rows[0]!.n);
}

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'res-status');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('POST /reservations/{id}/no-show (RES-005)', () => {
  it('frees the table and records the fee; the same key replays; a second mark changes nothing', async () => {
    await owner.query(
      `INSERT INTO location_reservation_settings (organisation_id, location_id, no_show_fee_per_guest, no_show_fee_currency)
       VALUES ($1, $2, 12.50, 'EUR')
       ON CONFLICT (location_id) DO UPDATE SET no_show_fee_per_guest = 12.50, no_show_fee_currency = 'EUR'`,
      [r.scope.organisationId, r.scope.locationId],
    );
    try {
      const made = await book({ seat: table(r.k1.id), partySize: 3 });
      const headers = idempotency();
      const res = await action(r.admin, made.id, 'no-show', { version: made.version }, headers);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(Reservation.parse(res.body)).toMatchObject({
        bookingStatus: 'no_show',
        seatId: null,
        noShowFee: { amount: '37.50', currency: 'EUR' },
        version: made.version + 1,
      });
      const replay = await action(r.admin, made.id, 'no-show', { version: made.version }, headers);
      expect(replay.status).toBe(200);
      expect(replay.headers[IDEMPOTENT_REPLAYED_HEADER.toLowerCase()]).toBe('true');
      const again = await action(r.admin, made.id, 'no-show', {});
      expect(again.status).toBe(200);
      expect(again.body.version).toBe(made.version + 1);
      expect(await audits(made.id, 'reservation.no_show')).toBe(1);
      // The table is free again at that time.
      await book({ seat: table(r.k1.id) });
    } finally {
      await owner.query(
        'UPDATE location_reservation_settings SET no_show_fee_per_guest = NULL, no_show_fee_currency = NULL WHERE location_id = $1',
        [r.scope.locationId],
      );
    }
  });

  it('a stale version is 409 STALE_VERSION; a seated guest or a cancellation is 409 INVALID_TRANSITION', async () => {
    const made = await book({ seat: table(r.k2.id), time: '18:00' });
    const stale = await action(r.admin, made.id, 'no-show', { version: made.version + 5 });
    expect(stale.status).toBe(409);
    expect(errorOf(stale).code).toBe('STALE_VERSION');
    await action(r.admin, made.id, 'visit', { visitStatus: 'seated' });
    const seated = await action(r.admin, made.id, 'no-show', {});
    expect(seated.status).toBe(409);
    expect(errorOf(seated).code).toBe('INVALID_TRANSITION');
    const cancelled = await book({ seat: table(r.s2.id), time: '18:00' });
    await action(r.admin, cancelled.id, 'cancel', {});
    const fromCancel = await action(r.admin, cancelled.id, 'no-show', {});
    expect(fromCancel.status).toBe(409);
    expect(errorOf(fromCancel).code).toBe('INVALID_TRANSITION');
  });
});

describe('POST /reservations/{id}/restore', () => {
  it('a cancellation comes back on its table after the full check', async () => {
    const made = await book({ seat: table(r.s1.id), date: '2026-10-02' });
    await action(r.admin, made.id, 'cancel', {});
    const res = await action(r.admin, made.id, 'restore', {});
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(ReservationResult.parse(res.body).reservation).toMatchObject({
      bookingStatus: 'confirmed',
      seatId: r.s1.id,
      cancelledAt: null,
    });
  });

  it('when its table was taken meanwhile: 409 CAPACITY_CHANGED and the reservation stays cancelled', async () => {
    const made = await book({ seat: table(r.s2.id), date: '2026-10-03' });
    await action(r.admin, made.id, 'cancel', {});
    await book({ seat: table(r.s2.id), date: '2026-10-03' });
    const res = await action(r.admin, made.id, 'restore', {});
    expect(res.status).toBe(409);
    expect(errorOf(res).code).toBe('CAPACITY_CHANGED');
    const still = Reservation.parse((await r.admin.send('get', r.path(`/reservations/${made.id}`))).body);
    expect(still).toMatchObject({ bookingStatus: 'cancelled', version: made.version + 1 });
  });

  it('restoring a confirmed reservation changes nothing (already the target state, register DR-63)', async () => {
    const made = await book({ seat: table(r.k2.id), date: '2026-10-04' });
    const res = await action(r.admin, made.id, 'restore', {});
    expect(res.status).toBe(200);
    expect(ReservationResult.parse(res.body).reservation).toMatchObject({
      bookingStatus: 'confirmed',
      version: made.version,
    });
    expect(await audits(made.id, 'reservation.restore')).toBe(0);
    // A request is not a cancellation: restoring it is refused.
    const request = await book({
      seat: { type: 'zone', id: r.kamer.id },
      partySize: 4,
      bookingStatus: 'request',
      date: '2026-10-04',
    });
    const refused = await action(r.admin, request.id, 'restore', {});
    expect(refused.status).toBe(409);
    expect(errorOf(refused).code).toBe('INVALID_TRANSITION');
  });
});

describe('POST /reservations/{id}/confirm (RES-014)', () => {
  it('a request is confirmed on a named table; confirming again changes nothing; a cancellation cannot be confirmed', async () => {
    const request = await book({
      seat: { type: 'zone', id: r.kamer.id },
      partySize: 4,
      bookingStatus: 'request',
      date: '2026-10-05',
    });
    expect(request).toMatchObject({ bookingStatus: 'request', seatId: null });
    const res = await action(r.admin, request.id, 'confirm', { version: request.version, seat: table(r.k1.id) });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(ReservationResult.parse(res.body).reservation).toMatchObject({
      bookingStatus: 'confirmed',
      seatId: r.k1.id,
      version: request.version + 1,
    });
    expect(await audits(request.id, 'reservation.confirm')).toBe(1);
    const twice = await action(r.admin, request.id, 'confirm', {});
    expect(twice.status).toBe(200);
    expect(twice.body.reservation.version).toBe(request.version + 1);
    expect(await audits(request.id, 'reservation.confirm')).toBe(1);
    const cancelled = await book({ seat: table(r.s1.id), date: '2026-10-05' });
    await action(r.admin, cancelled.id, 'cancel', {});
    const fromCancel = await action(r.admin, cancelled.id, 'confirm', {});
    expect(fromCancel.status).toBe(409);
    expect(errorOf(fromCancel).code).toBe('INVALID_TRANSITION');
  });

  it('a table too small or taken is refused and the request stays a request', async () => {
    const request = await book({
      seat: { type: 'zone', id: r.serre.id },
      partySize: 4,
      bookingStatus: 'request',
      date: '2026-10-06',
    });
    const small = await action(r.admin, request.id, 'confirm', { seat: table(r.s1.id) });
    expect(small.status).toBe(422);
    expect(errorOf(small).details).toContainEqual(expect.objectContaining({ field: 'seatId', code: 'too-small' }));
    await book({ seat: table(r.k2.id), partySize: 4, date: '2026-10-06' });
    const taken = await action(r.admin, request.id, 'confirm', { seat: table(r.k2.id) });
    expect(taken.status).toBe(409);
    expect(errorOf(taken).code).toBe('CAPACITY_CHANGED');
    const still = Reservation.parse((await r.admin.send('get', r.path(`/reservations/${request.id}`))).body);
    expect(still).toMatchObject({ bookingStatus: 'request', seatId: null, version: request.version });
  });
});

describe('permissions and scope', () => {
  it('floor staff and read-only users get 403 on all three; another tenant gets 404', async () => {
    const made = await book({ seat: table(r.k1.id), date: '2026-10-07' });
    const request = await book({
      seat: { type: 'zone', id: r.kamer.id },
      partySize: 4,
      bookingStatus: 'request',
      date: '2026-10-07',
      time: '20:00',
    });
    for (const role of ['floor_staff', 'read_only'] as const) {
      const user = await createStaff(app);
      await grant(app, user.id, r.scope, role);
      const who = await signIn(app, user.email);
      expect((await action(who, made.id, 'no-show')).status, `${role} no-show`).toBe(403);
      expect((await action(who, made.id, 'restore')).status, `${role} restore`).toBe(403);
      expect((await action(who, request.id, 'confirm')).status, `${role} confirm`).toBe(403);
    }
    const other = await restaurant(app, 'res-status-b');
    for (const [id, name] of [
      [made.id, 'no-show'],
      [made.id, 'restore'],
      [request.id, 'confirm'],
    ] as const) {
      const res = await other.admin.send(
        'post',
        other.path(`/reservations/${id}/${name}`),
        {},
        { headers: idempotency() },
      );
      expect(res.status, name).toBe(404);
    }
    const unchanged = Reservation.parse((await r.admin.send('get', r.path(`/reservations/${made.id}`))).body);
    expect(unchanged).toMatchObject({ bookingStatus: 'confirmed', version: made.version });
  });

  it('every route requires an Idempotency-Key and refuses unknown fields', async () => {
    const made = await book({ seat: table(r.s1.id), date: '2026-10-08' });
    const noKey = await r.admin.send('post', r.path(`/reservations/${made.id}/no-show`), {});
    expect(noKey.status).toBe(400);
    expect(errorOf(noKey).code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    const extra = await action(r.admin, made.id, 'confirm', { bookingStatus: 'confirmed' });
    expect(extra.status).toBe(422);
  });
});
