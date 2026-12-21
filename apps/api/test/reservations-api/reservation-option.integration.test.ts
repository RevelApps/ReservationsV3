import type { INestApplication } from '@nestjs/common';
import { Reservation, ReservationResult } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { errorOf } from '../support/auth-client';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';

// ZC item 2 (Zenchef "option") against a real database: a live, expected
// reservation is held under option until a moment after now and before its
// arrival, version-checked and audited; lifting it is the same route with
// until: null; the table and capacity never change; a cancelled reservation
// cannot get an option; nothing cancels an expired option by itself.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-20T10:00:00.000Z')); // Sunday 20 September
const DATE = '2026-09-24'; // Thursday; 19:00 in Amsterdam = 17:00 UTC

const make = async (seat: string) =>
  ReservationResult.parse(
    (
      await r.admin.send(
        'post',
        r.path('/reservations'),
        { date: DATE, time: '19:00', partySize: 2, channel: 'counter', seat: { type: 'table', id: seat } },
        { headers: idempotency() },
      )
    ).body,
  ).reservation;
const option = (id: string, until: string | null, version: number) =>
  r.admin.send('post', r.path(`/reservations/${id}/option`), { until, version }, { headers: idempotency() });

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'res-option');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('a reservation under option (ZC item 2)', () => {
  it('sets an option, keeps the table, refuses a stale version, a past moment and one after the arrival', async () => {
    const a = await make(r.k1.id);
    expect(a.optionUntil).toBeNull();
    const set = await option(a.id, '2026-09-22T12:00:00.000Z', a.version);
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    const held = Reservation.parse(set.body);
    expect(held).toMatchObject({ optionUntil: '2026-09-22T12:00:00.000Z', seatId: r.k1.id, version: a.version + 1 });

    const stale = await option(a.id, null, a.version);
    expect(stale.status).toBe(409);
    expect(errorOf(stale).code).toBe('STALE_VERSION');

    const past = await option(a.id, '2026-09-20T09:00:00.000Z', held.version);
    expect(past.status).toBe(422);
    expect(JSON.stringify(past.body)).toContain('option_in_past');
    const after = await option(a.id, '2026-09-24T17:00:01.000Z', held.version);
    expect(after.status).toBe(422);
    expect(JSON.stringify(after.body)).toContain('option_after_arrival');

    // The fake clock stands still: one second later, so the two audit entries do not share a moment.
    clock.advance(1_000);
    const lifted = await option(a.id, null, held.version);
    expect(lifted.status).toBe(200);
    expect(Reservation.parse(lifted.body)).toMatchObject({ optionUntil: null, seatId: r.k1.id });

    const audit = await owner.query<{ action: string }>(
      `SELECT action FROM audit_event WHERE entity_id = $1 AND action LIKE 'reservation.option%' ORDER BY occurred_at`,
      [a.id],
    );
    expect(audit.rows.map((row) => row.action)).toEqual(['reservation.option_set', 'reservation.option_cleared']);
  });

  it('an option that ran out stays as it was; a cancelled reservation cannot get one', async () => {
    const b = await make(r.k2.id);
    const set = Reservation.parse((await option(b.id, '2026-09-21T10:00:00.000Z', b.version)).body);
    clock.advance(new Date('2026-09-21T11:00:00.000Z').getTime() - clock.now().getTime());
    const read = Reservation.parse((await r.admin.send('get', r.path(`/reservations/${b.id}`))).body);
    expect(read).toMatchObject({ bookingStatus: 'confirmed', optionUntil: '2026-09-21T10:00:00.000Z' });
    expect(
      (await r.admin.send('post', r.path(`/reservations/${b.id}/cancel`), {}, { headers: idempotency() })).status,
    ).toBe(200);
    const cancelled = Reservation.parse((await r.admin.send('get', r.path(`/reservations/${b.id}`))).body);
    const refused = await option(b.id, '2026-09-23T10:00:00.000Z', cancelled.version);
    expect(refused.status).toBe(409);
    expect(errorOf(refused).code).toBe('INVALID_TRANSITION');
    expect(set.version).toBeGreaterThan(b.version);
  });
});

describe('a move keeps the option no later than the arrival (ZC item 2, Codex finding 1)', () => {
  // The clock stands at 21 September 11:00 UTC after the tests above.
  const read = async (id: string) => Reservation.parse((await r.admin.send('get', r.path(`/reservations/${id}`))).body);
  const makeOn = async (date: string, seat: string) =>
    ReservationResult.parse(
      (
        await r.admin.send(
          'post',
          r.path('/reservations'),
          { date, time: '19:00', partySize: 2, channel: 'counter', seat: { type: 'table', id: seat } },
          { headers: idempotency() },
        )
      ).body,
    ).reservation;

  it('a staff move to an earlier day brings the option back to the new arrival; a later move keeps it', async () => {
    const a = await makeOn('2026-09-26', r.k1.id);
    const held = Reservation.parse((await option(a.id, '2026-09-25T12:00:00.000Z', a.version)).body);
    const later = await r.admin.send(
      'patch',
      r.path(`/reservations/${a.id}`),
      { version: held.version, patch: { time: '20:00' } },
      { headers: idempotency() },
    );
    expect(later.status, JSON.stringify(later.body)).toBe(200);
    expect(ReservationResult.parse(later.body).reservation.optionUntil).toBe('2026-09-25T12:00:00.000Z');

    const earlier = await r.admin.send(
      'patch',
      r.path(`/reservations/${a.id}`),
      {
        version: ReservationResult.parse(later.body).reservation.version,
        patch: { date: '2026-09-23', time: '19:00' },
      },
      { headers: idempotency() },
    );
    expect(earlier.status, JSON.stringify(earlier.body)).toBe(200);
    const moved = await read(a.id);
    expect(moved).toMatchObject({ date: '2026-09-23', time: '19:00', optionUntil: '2026-09-23T17:00:00.000Z' });
    expect(Date.parse(moved.optionUntil!)).toBeLessThanOrEqual(Date.parse(moved.startAt));
    // The clamp is in the update's audit entry, not silent. Both updates share the fake clock's
    // moment, so the entry is picked by its changed optionUntil, not by its place in time.
    const audit = await owner.query<{ before_json: { optionUntil?: string }; after_json: { optionUntil?: string } }>(
      `SELECT before_json, after_json FROM audit_event WHERE entity_id = $1 AND action = 'reservation.update'
       AND after_json->>'optionUntil' = '2026-09-23T17:00:00.000Z'`,
      [a.id],
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]).toMatchObject({
      before_json: { optionUntil: '2026-09-25T12:00:00.000Z' },
      after_json: { optionUntil: '2026-09-23T17:00:00.000Z' },
    });
  });

  it('a swap to an earlier day brings the option back to the new arrival', async () => {
    const a = await makeOn('2026-09-27', r.k1.id);
    const b = await makeOn('2026-09-27', r.k2.id);
    const held = Reservation.parse((await option(a.id, '2026-09-26T12:00:00.000Z', a.version)).body);
    const swapped = await r.admin.send(
      'post',
      r.path(`/reservations/${a.id}/swap`),
      { version: held.version, date: '2026-09-25', time: '19:00', otherId: b.id, otherVersion: b.version },
      { headers: idempotency() },
    );
    expect(swapped.status, JSON.stringify(swapped.body)).toBe(200);
    expect(await read(a.id)).toMatchObject({ date: '2026-09-25', optionUntil: '2026-09-25T17:00:00.000Z' });
    expect((await read(b.id)).optionUntil).toBeNull();
  });
});

describe('only while the guest is expected (ZC item 2, Codex finding 4)', () => {
  it('an arrived or seated reservation cannot be put under option; one held keeps its value through the visit', async () => {
    const make2 = async (time: string, seat: string) =>
      ReservationResult.parse(
        (
          await r.admin.send(
            'post',
            r.path('/reservations'),
            { date: '2026-09-28', time, partySize: 2, channel: 'counter', seat: { type: 'table', id: seat } },
            { headers: idempotency() },
          )
        ).body,
      ).reservation;
    const visit = (id: string, visitStatus: string) =>
      r.admin.send('post', r.path(`/reservations/${id}/visit`), { visitStatus }, { headers: idempotency() });
    const a = await make2('19:00', r.s1.id);
    expect((await visit(a.id, 'arrived')).status).toBe(200);
    const arrived = Reservation.parse((await r.admin.send('get', r.path(`/reservations/${a.id}`))).body);
    const refused = await option(a.id, '2026-09-27T10:00:00.000Z', arrived.version);
    expect(refused.status).toBe(409);
    expect(errorOf(refused).code).toBe('INVALID_TRANSITION');

    const b = await make2('19:00', r.s2.id);
    const held = Reservation.parse((await option(b.id, '2026-09-27T10:00:00.000Z', b.version)).body);
    expect((await visit(b.id, 'seated')).status).toBe(200);
    const seated = Reservation.parse((await r.admin.send('get', r.path(`/reservations/${b.id}`))).body);
    expect(seated).toMatchObject({ visitStatus: 'seated', optionUntil: held.optionUntil });
    // Lifting it is a change of an option, refused once the guest is in (the web shows none then).
    expect((await option(b.id, null, seated.version)).status).toBe(409);
  });
});
