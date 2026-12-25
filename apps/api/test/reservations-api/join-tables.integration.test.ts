import type { INestApplication } from '@nestjs/common';
import { FeasibleDraftList, Reservation, ReservationResult } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { createStaff } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// DR-207: staff put tables together for a party none of them takes alone. The combination is made with the
// booking, kept, and used again. Kamer: K1, K2 (4 each, no combination); Serre: S1, S2 (2) and S1+S2 (4).

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
let host: Awaited<ReturnType<typeof signIn>>;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const override = { codes: ['too-small'], reason: 'Bewust gekozen' };

const book = async (body: Record<string, unknown>) => {
  const res = await r.admin.send(
    'post',
    r.path('/reservations'),
    { channel: 'counter', ...body },
    { headers: idempotency() },
  );
  return { status: res.status, body: res.body as unknown };
};
const booked = async (body: Record<string, unknown>): Promise<Reservation> => {
  const res = await book(body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return ReservationResult.parse(res.body).reservation;
};
const patch = async (x: Reservation, change: object, as = r.admin) => {
  const res = await as.send(
    'patch',
    r.path(`/reservations/${x.id}`),
    { version: x.version, patch: change },
    { headers: idempotency() },
  );
  return { status: res.status, body: res.body as unknown };
};
const patched = async (x: Reservation, change: object): Promise<Reservation> => {
  const res = await patch(x, change);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return ReservationResult.parse(res.body).reservation;
};
const kamer = () => ({ type: 'zone', id: r.kamer.id });
const both = () => ({ type: 'tables', ids: [r.k2.id, r.k1.id] });
const combinations = async () =>
  (
    await owner.query<{ id: string; name: string; seats: number; min_party: number; online_bookable: boolean }>(
      'SELECT id, name, seats, min_party, online_bookable FROM table_combination WHERE location_id = $1 AND zone_id = $2',
      [r.scope.locationId, r.kamer.id],
    )
  ).rows;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'join-tables');
  const user = await createStaff(app);
  await grant(app, user.id, r.scope, 'host');
  host = await signIn(app, user.email);
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('tables put together by staff (DR-207)', () => {
  it('a refused booking leaves no combination behind; a host may not make a new one', async () => {
    const taken = await booked({
      date: '2026-09-28',
      time: '19:00',
      partySize: 2,
      seat: { type: 'table', id: r.k2.id },
    });
    const party = await booked({ date: '2026-09-28', time: '19:00', partySize: 3, seat: kamer() });
    const refused = await patch(party, { seat: both(), override });
    expect(refused.status).toBe(409);
    expect(JSON.stringify(refused.body)).toContain('overlap');
    expect(await combinations()).toEqual([]);
    expect((await patch(party, { seat: { type: 'tables', ids: [r.k1.id, r.k2.id] } }, host)).status).toBe(403);
    expect((await patch(party, { seat: { type: 'table', id: r.k1.id }, override }, host)).status).toBe(403);
    expect(taken.seatId).toBe(r.k2.id);
  });

  it('makes the combination once, keeps it, and both tables are taken', async () => {
    const eight = await booked({ date: '2026-09-29', time: '19:00', partySize: 8, seat: both(), override });
    const [made, ...others] = await combinations();
    expect(others).toEqual([]);
    expect(made).toMatchObject({ name: 'K1 + K2', seats: 8, min_party: 5, online_bookable: false });
    expect(eight.seatId).toBe(made!.id);
    for (const table of [r.k1, r.k2]) {
      const res = await book({
        date: '2026-09-29',
        time: '19:30',
        partySize: 2,
        seat: { type: 'table', id: table.id },
      });
      expect(res.status).toBe(409);
    }
    // The next evening the same tables give the same combination, also for a host, in any order.
    const next = await booked({ date: '2026-09-30', time: '19:00', partySize: 6, seat: kamer() });
    const res = await patch(next, { seat: both() }, host);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(ReservationResult.parse(res.body).reservation.seatId).toBe(made!.id);
    expect(await combinations()).toHaveLength(1);
    const audit = await owner.query(
      "SELECT 1 FROM audit_event WHERE action = 'floor.combination_created' AND entity_id = $1",
      [made!.id],
    );
    expect(audit.rowCount).toBe(1);
  });

  it('restores an archived combination instead of making a second one', async () => {
    const [made] = await combinations();
    await owner.query('UPDATE table_combination SET archived_at = now() WHERE id = $1', [made!.id]);
    const again = await booked({ date: '2026-10-05', time: '19:00', partySize: 8, seat: both(), override });
    expect(again.seatId).toBe(made!.id);
    expect(await combinations()).toHaveLength(1);
  });

  it('a party larger than the tables sits there on purpose, and a later time change keeps it', async () => {
    const ten = await booked({ date: '2026-10-06', time: '18:00', partySize: 4, seat: { type: 'table', id: r.k1.id } });
    expect((await patch(ten, { partySize: 7 })).status).toBe(422);
    const seated = await patched(ten, { partySize: 7, override });
    expect(seated.seatId).toBe(r.k1.id);
    const later = await patched(seated, { time: '18:30' });
    expect(later).toMatchObject({ seatId: r.k1.id, partySize: 7, time: '18:30' });
    expect((await patch(later, { partySize: 8 })).status).toBe(422);
  });

  it('a guest’s online request is accepted at tables put together', async () => {
    const request = await booked({
      date: '2026-10-07',
      time: '19:00',
      partySize: 8,
      seat: kamer(),
      channel: 'counter',
      bookingStatus: 'request',
    });
    await owner.query("UPDATE reservation SET channel = 'online' WHERE id = $1", [request.id]);
    const res = await r.admin.send(
      'post',
      r.path(`/reservations/${request.id}/confirm`),
      { version: request.version, seat: both(), override },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const done = ReservationResult.parse(res.body).reservation;
    expect(done).toMatchObject({ bookingStatus: 'confirmed', seatId: (await combinations())[0]!.id });
    expect((await patched(done, { time: '19:30' })).seatId).toBe(done.seatId);
  });

  it('refuses tables of two zones and the same table twice', async () => {
    const x = await booked({ date: '2026-10-08', time: '19:00', partySize: 4, seat: kamer() });
    for (const ids of [
      [r.k1.id, r.s1.id],
      [r.k1.id, r.k1.id],
    ])
      expect((await patch(x, { seat: { type: 'tables', ids }, override })).status).toBe(422);
  });

  it('lists every free table for a party no table takes, with its own tables as free', async () => {
    const x = await booked({ date: '2026-10-09', time: '19:00', partySize: 2, seat: { type: 'table', id: r.k2.id } });
    const list = async (extra: object) => {
      const res = await r.admin.send(
        'post',
        r.path('/assignments/feasible-draft'),
        { date: '2026-10-09', time: '19:00', partySize: 18, ...extra },
        { headers: idempotency() },
      );
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return FeasibleDraftList.parse(res.body).items.map((s) => s.id);
    };
    expect(await list({})).toEqual([]);
    const free = await list({ anySize: true });
    expect(free).toEqual(expect.arrayContaining([r.k1.id, r.s1.id, r.s2.id]));
    expect(free).not.toContain(r.k2.id);
    expect(await list({ anySize: true, reservationId: x.id })).toContain(r.k2.id);
  });
});
