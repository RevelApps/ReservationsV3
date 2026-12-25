import type { INestApplication } from '@nestjs/common';
import { FeasibleDraftList, Reservation, ReservationResult, ReservationType } from '@guestit/contracts';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { createStaff } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// DR-207: staff put tables together for a party none of them takes alone. The combination is made with the
// booking, kept, and used again. DR-210: that needs `table.assign`, not the right to break rules, so a host does
// it too. Kamer: K1, K2 (4 each, no combination); Serre: S1, S2 (2) and S1+S2 (4).

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
let host: Awaited<ReturnType<typeof signIn>>;
let hostId: string;
/** A host whose `table.assign` was taken away under Settings → Staff. */
let noTables: Awaited<ReturnType<typeof signIn>>;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const override = { codes: ['too-small'], reason: 'Bewust gekozen' };

const book = async (body: Record<string, unknown>, as = r.admin) => {
  const res = await as.send(
    'post',
    r.path('/reservations'),
    { channel: 'counter', ...body },
    { headers: idempotency() },
  );
  return { status: res.status, body: res.body as unknown };
};
const booked = async (body: Record<string, unknown>, as = r.admin): Promise<Reservation> => {
  const res = await book(body, as);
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
const patched = async (x: Reservation, change: object, as = r.admin): Promise<Reservation> => {
  const res = await patch(x, change, as);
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
  hostId = user.id;
  const without = await createStaff(app);
  await grant(app, without.id, r.scope, 'host');
  noTables = await signIn(app, without.email);
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  await owner.query(
    `INSERT INTO staff_permission_override (organisation_id, membership_id, permission_key, granted)
     SELECT organisation_id, id, 'table.assign', false FROM membership WHERE user_id = $1`,
    [without.id],
  );
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('tables put together by staff (DR-207)', () => {
  it('a refused booking leaves no combination behind, whoever asks', async () => {
    const taken = await booked({
      date: '2026-09-28',
      time: '19:00',
      partySize: 2,
      seat: { type: 'table', id: r.k2.id },
    });
    const party = await booked({ date: '2026-09-28', time: '19:00', partySize: 3, seat: kamer() });
    for (const as of [r.admin, host]) {
      const refused = await patch(party, { seat: both(), override }, as);
      expect(refused.status).toBe(409);
      expect(JSON.stringify(refused.body)).toContain('overlap');
    }
    expect((await patch(party, { seat: both(), override }, noTables)).status).toBe(403);
    expect(await combinations()).toEqual([]);
    expect(taken.seatId).toBe(r.k2.id);
  });

  it('makes the combination once, keeps it, and both tables are taken; a host may (DR-210)', async () => {
    const eight = await booked({ date: '2026-09-29', time: '19:00', partySize: 8, seat: both(), override }, host);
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
    const audit = await owner.query<{ actor_id: string }>(
      "SELECT actor_id FROM audit_event WHERE action = 'floor.combination_created' AND entity_id = $1",
      [made!.id],
    );
    expect(audit.rows).toEqual([{ actor_id: hostId }]);
  });

  it('restores an archived combination instead of making a second one, and not for guests online', async () => {
    const [made] = await combinations();
    await owner.query('UPDATE table_combination SET archived_at = now(), online_bookable = true WHERE id = $1', [
      made!.id,
    ]);
    const again = await booked({ date: '2026-10-05', time: '19:00', partySize: 8, seat: both(), override });
    expect(again.seatId).toBe(made!.id);
    expect(await combinations()).toMatchObject([{ id: made!.id, online_bookable: false }]);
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

describe('a table that is too small is a choice of table, not a broken rule (DR-210)', () => {
  const k1 = () => ({ type: 'table', id: r.k1.id });
  const k2 = () => ({ type: 'table', id: r.k2.id });
  const codes = (res: { body: unknown }) =>
    ((res.body as { error?: { details?: { code: string }[] } }).error?.details ?? []).map((d) => d.code);

  it('a host seats a party there, and the choice is recorded', async () => {
    const x = await booked({ date: '2026-10-12', time: '19:00', partySize: 4, seat: kamer() }, host);
    const refused = await patch(x, { partySize: 7, seat: k1() }, host);
    expect(refused.status).toBe(422);
    expect(codes(refused)).toEqual(['too-small']);
    const seated = await patched(x, { partySize: 7, seat: k1(), override }, host);
    expect(seated).toMatchObject({ seatId: r.k1.id, partySize: 7 });
    const audit = await owner.query<{ actor_id: string; after_json: unknown }>(
      "SELECT actor_id, after_json FROM audit_event WHERE action = 'capacity.override' AND entity_id = $1",
      [x.id],
    );
    expect(audit.rows).toEqual([{ actor_id: hostId, after_json: { codes: ['too-small'], reason: 'Bewust gekozen' } }]);
    expect((await book({ date: '2026-10-12', time: '19:00', partySize: 9, seat: k2(), override }, host)).status).toBe(
      201,
    );
  });

  it('without `table.assign` it stays refused, and a taken table is refused for everybody', async () => {
    const x = await booked({ date: '2026-10-13', time: '19:00', partySize: 4, seat: kamer() });
    expect((await patch(x, { partySize: 7, override }, noTables)).status).toBe(403);
    expect((await patch(x, { seat: k1(), override }, noTables)).status).toBe(403);
    const six = { date: '2026-10-13', time: '19:00', partySize: 6, seat: k1(), override };
    expect((await book(six, noTables)).status).toBe(403);
    await booked(six, host);
    const taken = await patch(x, { seat: k1(), override }, host);
    expect(taken.status).toBe(409);
    expect(codes(taken)).toEqual(['overlap']);
  });

  it('any other rule still needs the right to override, also together with a small table', async () => {
    const late = { date: '2026-10-12', time: '14:00', partySize: 7, seat: k1() };
    const closed = await book({ ...late, override }, host);
    expect(closed.status).toBe(422);
    expect(codes(closed)).toEqual(['outside-service']);
    for (const list of [['outside-service'], ['too-small', 'outside-service'], ['too-small', 'blocked']]) {
      const res = await book({ ...late, override: { codes: list, reason: 'Toch' } }, host);
      expect(res.status, list.join()).toBe(403);
    }
    // One request carries both, for who may (95-2).
    const both2 = { codes: ['too-small', 'outside-service'], reason: 'Toch' };
    expect((await booked({ ...late, override: both2 })).seatId).toBe(r.k1.id);
  });

  it('another table for a saved booking is not judged by the limits of its time', async () => {
    const early = await booked({
      date: '2026-10-14',
      time: '14:00',
      partySize: 2,
      seat: k1(),
      override: { codes: ['outside-service'], reason: 'Besloten lunch' },
    });
    const moved = await patched(early, { seat: k2() }, host);
    expect(moved).toMatchObject({ seatId: r.k2.id, time: '14:00' });
    // The time, the party, the stay and the type still are.
    for (const change of [{ time: '14:15' }, { partySize: 3 }, { durationMinutes: 120 }]) {
      const res = await patch(moved, { ...change, seat: k1() }, host);
      expect(res.status, JSON.stringify(change)).toBe(422);
      expect(codes(res)).toContain('outside-service');
    }
  });

  it('accepting a request still judges the limits of its time, also after it got another table', async () => {
    const at = { date: '2026-10-16', time: '19:00' };
    const request = await booked({ ...at, partySize: 4, seat: k1(), bookingStatus: 'request' });
    const moved = await patched(request, { seat: k2() }, host);
    expect(moved).toMatchObject({ bookingStatus: 'request', seatId: r.k2.id });
    const accept = async (extra: object) => {
      const body = { version: moved.version, ...extra };
      const res = await host.send('post', r.path(`/reservations/${moved.id}/confirm`), body, {
        headers: idempotency(),
      });
      return { status: res.status, body: res.body as unknown };
    };
    // Fewer guests may arrive at that moment than the request has.
    const limit = (max: number | null) =>
      owner.query(
        `INSERT INTO location_capacity_settings (organisation_id, location_id, arrival_max_per_slot) VALUES ($1, $2, $3)
         ON CONFLICT (location_id) DO UPDATE SET arrival_max_per_slot = excluded.arrival_max_per_slot`,
        [r.scope.organisationId, r.scope.locationId, max],
      );
    await limit(3);
    try {
      for (const extra of [{}, { seat: k1() }]) {
        const res = await accept(extra);
        // 409, not 422: this limit depends on the other bookings of that moment.
        expect(res.status, JSON.stringify(extra)).toBe(409);
        expect(codes(res)).toContain('arrival-cap');
      }
    } finally {
      await limit(null);
    }
    expect((await accept({})).status).toBe(200);
  });

  it('a party larger than every table waits in its zone, moves in time and gets its tables later', async () => {
    // Kamer has 8 seats and, without the combination, no table for more than 4.
    await owner.query('UPDATE table_combination SET archived_at = now() WHERE zone_id = $1', [r.kamer.id]);
    const wait = { date: '2026-10-15', time: '18:00', partySize: 6, seat: kamer() };
    const refused = await book(wait, host);
    expect(refused.status).toBe(422);
    expect(codes(refused)).toEqual(['no-fitting-seat']);
    const x = await booked({ ...wait, override }, host);
    expect(x).toMatchObject({ seatId: null, partySize: 6 });
    const later = await patched(x, { time: '18:30' }, host);
    expect(later).toMatchObject({ seatId: null, time: '18:30' });
    expect(codes(await patch(later, { partySize: 7 }, host))).toContain('no-fitting-seat');
    expect(codes(await patch(later, { seat: { type: 'zone', id: r.serre.id } }, host))).toContain('no-fitting-seat');
    expect((await patched(later, { seat: both() }, host)).seatId).toBe((await combinations())[0]!.id);
  });

  it('never makes the server choose a table that is too small', async () => {
    const auto = { date: '2026-10-19', time: '19:00', partySize: 9, seat: { type: 'auto' } };
    for (const body of [auto, { ...auto, override }]) {
      const res = await book(body);
      expect(res.status, JSON.stringify(res.body)).toBe(422);
      expect(codes(res)).toEqual(['no-zone']);
    }
    // What an override does waive is recorded, also when the server chose the table.
    const x = await booked({
      ...auto,
      time: '14:00',
      partySize: 2,
      override: { codes: ['outside-service', 'too-small'], reason: 'Besloten lunch' },
    });
    expect(x.seatId).not.toBeNull();
    const audit = await owner.query<{ after_json: unknown }>(
      "SELECT after_json FROM audit_event WHERE action = 'capacity.override' AND entity_id = $1",
      [x.id],
    );
    expect(audit.rows).toEqual([{ after_json: { codes: ['outside-service'], reason: 'Besloten lunch' } }]);
  });

  it('lists what this person can save, also at a time with a limit, and says why a table is not free', async () => {
    const at = { date: '2026-10-20', time: '14:00' };
    const lunch = { codes: ['outside-service'], reason: 'Besloten lunch' };
    await booked({ ...at, partySize: 2, seat: k1(), override: lunch });
    await owner.query(
      `INSERT INTO table_block (organisation_id, location_id, table_id, starts_at, ends_at, reason)
       SELECT organisation_id, location_id, id, '2026-10-20T10:00Z', '2026-10-20T20:00Z', 'damaged' FROM floor_table WHERE id = $1`,
      [r.s1.id],
    );
    const list = async (extra: object, as = host) => {
      const res = await as.send(
        'post',
        r.path('/assignments/feasible-draft'),
        { ...at, partySize: 12, ...extra },
        { headers: idempotency() },
      );
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return FeasibleDraftList.parse(res.body);
    };
    const open = await list({ anySize: true });
    expect(open.items.filter((s) => s.type === 'table').map((s) => s.id)).toEqual(
      expect.arrayContaining([r.k2.id, r.s2.id]),
    );
    expect(open.unavailable).toHaveLength(2);
    expect(open.unavailable).toEqual(
      expect.arrayContaining([
        { id: r.k1.id, reason: 'occupied' },
        { id: r.s1.id, reason: 'blocked' },
      ]),
    );
    // Without `anySize` nothing changed: the closed hour gives no table, and no reasons per table.
    const plain = await list({ partySize: 2 });
    expect(plain.items).toEqual([]);
    expect(plain.unavailable).toBeUndefined();
  });

  it('lists for a saved booking what its type and its table requirements allow, as the save does', async () => {
    const made = await r.admin.send(
      'post',
      r.path('/reservation-types'),
      {
        name: 'Serre',
        colour: '#a8761f',
        active: true,
        availability: { zoneIds: [r.serre.id], days: [] },
      },
      { headers: idempotency() },
    );
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const type = ReservationType.parse(made.body);
    const at = { date: '2026-10-23', time: '19:00' };
    const list = async (x: Reservation, extra: object = {}) => {
      const res = await host.send(
        'post',
        r.path('/assignments/feasible-draft'),
        { ...at, partySize: 4, anySize: true, reservationId: x.id, ...extra },
        { headers: idempotency() },
      );
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const found = FeasibleDraftList.parse(res.body);
      return {
        free: found.items
          .filter((s) => s.type === 'table')
          .map((s) => s.id)
          .sort(),
        not: found.unavailable!.map((s) => [s.id, s.reason]).sort(),
      };
    };
    const group = await booked({
      ...at,
      partySize: 4,
      reservationTypeId: type.id,
      seat: { type: 'zone', id: r.serre.id },
    });
    const onlySerre = {
      free: [r.s1.id, r.s2.id].sort(),
      not: [
        [r.k1.id, 'other'],
        [r.k2.id, 'other'],
      ].sort(),
    };
    expect(await list(group)).toEqual(onlySerre);
    // The editor names the type it shows; without a type every zone counts again.
    expect((await list(group, { reservationTypeId: null })).not).toEqual([]);
    const refused = await patch(group, { seat: both(), override }, host);
    expect(refused.status).toBe(422);
    expect(codes(refused)).toContain('type-zone');

    const changed = await r.admin.send(
      'put',
      r.path(`/tables/${r.s2.id}`),
      {
        zoneId: r.s2.zoneId,
        label: r.s2.label,
        seats: r.s2.seats,
        attributes: ['wheelchair'],
        archived: false,
        version: r.s2.version,
      },
      { headers: idempotency() },
    );
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    await owner.query("UPDATE reservation SET required_attributes = ARRAY['wheelchair'] WHERE id = $1", [group.id]);
    expect((await list(group)).free).toEqual([r.s2.id]);
  });

  it('a table or combination that is gone is refused, never a server error', async () => {
    const x = await booked({ date: '2026-10-21', time: '19:00', partySize: 2, seat: kamer() });
    const gone = await patch(x, { seat: { type: 'table', id: randomUUID() } });
    expect(gone.status).toBe(422);
    expect(codes(gone)).toEqual(['no-table']);
    // Deleted between the look and the write: the database's own answer, for each of its keys.
    const keys = [
      'capacity_hold_combination_fkey',
      'capacity_hold_table_fkey',
      'table_assignment_combination_fkey',
      'table_assignment_table_fkey',
      'table_occupancy_table_fkey',
    ];
    const known = await owner.query<{ conname: string }>(
      "SELECT conname FROM pg_constraint WHERE contype = 'f' AND conname = ANY($1) ORDER BY conname",
      [keys],
    );
    expect(known.rows.map((row) => row.conname)).toEqual(keys);
    for (const constraint of keys)
      await expect(
        r.capacity.occupy(() => Promise.reject(Object.assign(new Error('gone'), { code: '23503', constraint }))),
      ).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: [{ field: 'seatId', code: 'no-table' }] });
    const other = Object.assign(new Error('other'), { code: '23503', constraint: 'reservation_guest_fkey' });
    await expect(r.capacity.occupy(() => Promise.reject(other))).rejects.toBe(other);
  });
});
