import type { INestApplication } from '@nestjs/common';
import {
  CapacitySettings,
  FeasibleList,
  Reservation,
  ReservationList,
  ReservationResult,
  WalkInOptions,
} from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { errorOf } from '../support/auth-client';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';

// Block B18 — the table assignment workflow (TABLE-004..007, RES-008; ADR
// 0004; register DR-71), translated from the prototype's `e2e_toewijzen`
// and the walk-in of `e2e_diensten`: the valid seats of a reservation, in the
// placement order; assigning through the reservation change (one write path,
// no extra guest capacity, a conflict changes nothing); provisional tables
// chosen by the server and final ones chosen by staff or made final on
// arrival; lock and unlock; the "to be assigned" work list; walk-ins.
//
// The restaurant (capacity-setup.ts): dinner 17:00–22:00 every day, a late
// service on Tuesday 21:30–01:00; Kamer K1, K2 (4 seats); Serre S1, S2 (2)
// and S1+S2 (4); Europe/Amsterdam; stay 90 and turn 15 minutes. The clock
// stands on Thursday 24 September 2026 at 19:32 local time (17:32Z); walk-ins
// are today, everything else on later days.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T17:32:00.000Z'));
const TODAY = '2026-09-24';
const GUEST = { actorType: 'guest' as const, actorId: null };

const send = (method: 'get' | 'post' | 'patch' | 'put', path: string, payload?: object) =>
  method === 'get'
    ? r.admin.send('get', r.path(path))
    : r.admin.send(method, r.path(path), payload ?? {}, { headers: idempotency() });

async function book(body: Record<string, unknown>): Promise<Reservation> {
  const res = await send('post', '/reservations', { partySize: 2, channel: 'counter', ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return ReservationResult.parse(res.body).reservation;
}

/** An online booking whose table the server chose (the public route's domain call, block B15). */
async function online(date: string, time: string, partySize = 2): Promise<Reservation> {
  const created = await r.reservations.create(
    r.scope,
    {
      date,
      time,
      partySize,
      channel: 'online',
      source: 'widget',
      autoSeat: true,
      contact: { name: 'Online Gast', email: `online-${date}-${time.replace(':', '')}@example.nl` },
      note: null,
    },
    GUEST,
  );
  return Reservation.parse((await send('get', `/reservations/${created.id}`)).body);
}

async function reload(id: string): Promise<Reservation> {
  return Reservation.parse((await send('get', `/reservations/${id}`)).body);
}

const patch = (current: Reservation, change: Record<string, unknown>) =>
  send('patch', `/reservations/${current.id}`, { version: current.version, patch: change });

const seat = (table: { id: string }) => ({ type: 'table', id: table.id });

async function feasible(id: string): Promise<FeasibleList> {
  const res = await send('post', '/assignments/feasible', { reservationId: id });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return FeasibleList.parse(res.body);
}

async function assignmentRows(reservationId: string) {
  const { rows } = await owner.query<{ id: string; active: boolean; state: string; locked: boolean; origin: string }>(
    'SELECT id, active, state, locked, origin FROM table_assignment WHERE reservation_id = $1 ORDER BY created_at, id',
    [reservationId],
  );
  return rows;
}

async function capacity(fields: Partial<CapacitySettings>): Promise<void> {
  const current = CapacitySettings.parse((await send('get', '/capacity-settings')).body);
  const { locationId: _location, ...rest } = current;
  const res = await send('put', '/capacity-settings', { ...rest, ...fields });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

async function walkIns(enabled: boolean): Promise<void> {
  await owner.query(
    `INSERT INTO location_reservation_settings (organisation_id, location_id, walkins_enabled) VALUES ($1, $2, $3)
     ON CONFLICT (location_id) DO UPDATE SET walkins_enabled = EXCLUDED.walkins_enabled`,
    [r.scope.organisationId, r.scope.locationId, enabled],
  );
}

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'assign-a');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('provisional and final (DR-71 a)', () => {
  it('a table the server chose online is provisional; a table staff chose is final', async () => {
    const web = await online('2026-09-28', '19:00');
    expect(web.assignment).toMatchObject({ state: 'provisional', origin: 'engine', locked: false });
    expect(web.seatId).not.toBeNull();
    const phone = await book({ date: '2026-09-28', time: '19:00', seat: seat(r.k1) });
    expect(phone.assignment).toMatchObject({ state: 'final', origin: 'staff', locked: false });
  });

  it('the guest arriving makes a provisional table final in place — no new history row', async () => {
    const web = await online('2026-09-28', '20:00');
    const visit = await send('post', `/reservations/${web.id}/visit`, { visitStatus: 'arrived', version: web.version });
    expect(visit.status, JSON.stringify(visit.body)).toBe(200);
    const after = Reservation.parse(visit.body);
    expect(after.assignment).toMatchObject({ id: web.assignment!.id, state: 'final', origin: 'engine' });
    expect(await assignmentRows(web.id)).toHaveLength(1);
  });

  it('staff moving a provisional table makes it final, keeping the history', async () => {
    const web = await online('2026-09-28', '17:30');
    const target = (await feasible(web.id)).items.find((item) => item.id !== web.seatId && item.type === 'table')!;
    const moved = await patch(web, { seat: { type: 'table', id: target.id } });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    const after = ReservationResult.parse(moved.body).reservation;
    expect(after.assignment).toMatchObject({ state: 'final', origin: 'staff' });
    const rows = await assignmentRows(web.id);
    expect(rows.map((row) => [row.active, row.state, row.origin])).toEqual([
      [false, 'provisional', 'engine'],
      [true, 'final', 'staff'],
    ]);
  });
});

describe('the valid seats of a reservation (acceptance 4)', () => {
  it('lists exactly the seats the engine accepts, in the placement order; the first is the best', async () => {
    const date = '2026-09-29';
    const res = await book({ date, time: '19:00', seat: { type: 'zone', id: r.serre.id } });
    const list = await feasible(res.id);
    expect(list.reasons).toEqual([]);
    // Fewest spare seats first, a single table before a combination (prototype suggestSeats).
    expect(list.items.map((item) => item.label)).toEqual(['S1', 'S2', 'K1', 'K2', 'S1+S2']);
    expect(list.items.map((item) => item.best)).toEqual([true, false, false, false, false]);
    expect(list.items[0]).toMatchObject({ type: 'table', id: r.s1.id, seats: 2, spare: 0, excluded: false });
    expect(list.items[4]).toMatchObject({ type: 'combination', id: r.duo.id, spare: 2 });
  });

  it('a seat taken at that time is not listed, and the change refuses it; every listed seat is accepted', async () => {
    const date = '2026-09-30';
    await book({ date, time: '19:00', partySize: 4, seat: seat(r.k1) });
    let current = await book({ date, time: '19:30', partySize: 4, seat: { type: 'zone', id: r.kamer.id } });
    const list = await feasible(current.id);
    expect(list.items.map((item) => item.label)).toEqual(['K2', 'S1+S2']);
    const refused = await patch(current, { seat: seat(r.k1) });
    expect(refused.status).toBe(409);
    expect(errorOf(refused).code).toBe('CAPACITY_CHANGED');
    for (const item of list.items) {
      const accepted = await patch(current, { seat: { type: item.type, id: item.id } });
      expect(accepted.status, `${item.label}: ${JSON.stringify(accepted.body)}`).toBe(200);
      current = ReservationResult.parse(accepted.body).reservation;
      expect(current.seatId).toBe(item.id);
    }
  });

  it('a cancelled reservation has no valid seats (409); an unknown one is 404', async () => {
    const res = await book({ date: '2026-09-30', time: '17:00', seat: { type: 'zone', id: r.serre.id } });
    expect((await send('post', `/reservations/${res.id}/cancel`, { version: res.version })).status).toBe(200);
    const cancelled = await send('post', '/assignments/feasible', { reservationId: res.id });
    expect(cancelled.status).toBe(409);
    expect(errorOf(cancelled).code).toBe('INVALID_TRANSITION');
    const unknown = await send('post', '/assignments/feasible', {
      reservationId: '00000000-0000-4000-8000-000000000000',
    });
    expect(unknown.status).toBe(404);
  });
});

describe('assigning (acceptances 1–3)', () => {
  it('giving a booking without a table a table consumes no extra guest capacity', async () => {
    await capacity({ serviceCap: 4 });
    try {
      const res = await book({
        date: '2026-10-01',
        time: '19:00',
        partySize: 4,
        seat: { type: 'zone', id: r.kamer.id },
      });
      const full = await send('post', '/reservations', {
        date: '2026-10-01',
        time: '19:15',
        partySize: 1,
        channel: 'counter',
        seat: { type: 'zone', id: r.kamer.id },
      });
      // The service is full (block B12: the limit answers 409 CAPACITY_CHANGED with the rule).
      expect(full.status).toBe(409);
      expect(errorOf(full).details).toContainEqual({ field: 'time', code: 'service-cap' });
      const assigned = await patch(res, { seat: seat(r.k2) });
      expect(assigned.status, JSON.stringify(assigned.body)).toBe(200);
      expect(ReservationResult.parse(assigned.body).reservation).toMatchObject({ seatId: r.k2.id, partySize: 4 });
    } finally {
      await capacity({ serviceCap: null });
    }
  });

  it('a conflict fails completely: the reservation, its version and its assignments stay as they were', async () => {
    const date = '2026-10-02';
    await book({ date, time: '19:00', seat: seat(r.s1) });
    const res = await book({ date, time: '19:30', seat: { type: 'zone', id: r.serre.id } });
    const audits = async () =>
      Number(
        (await owner.query<{ n: string }>('SELECT count(*) AS n FROM audit_event WHERE entity_id = $1', [res.id]))
          .rows[0]!.n,
      );
    const auditBefore = await audits();
    const refused = await patch(res, { seat: seat(r.s1), note: 'mag niet blijven staan' });
    expect(refused.status).toBe(409);
    const after = await reload(res.id);
    expect(after).toMatchObject({ version: res.version, seatId: null, assignment: null, note: null });
    expect(await assignmentRows(res.id)).toEqual([]);
    expect(await audits()).toBe(auditBefore);
  });
});

describe('lock and unlock (DR-71 b)', () => {
  it('locking makes a provisional table final and locked, versioned and audited with who and when', async () => {
    const web = await online('2026-10-05', '19:00');
    const res = await send('post', `/assignments/${web.assignment!.id}/lock`, { version: web.version });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const locked = Reservation.parse(res.body);
    expect(locked).toMatchObject({ version: web.version + 1, seatId: web.seatId });
    expect(locked.assignment).toMatchObject({ id: web.assignment!.id, state: 'final', locked: true, origin: 'engine' });
    const { rows } = await owner.query<{ locked_by: string; locked_at: Date | null }>(
      'SELECT locked_by, locked_at FROM table_assignment WHERE id = $1',
      [web.assignment!.id],
    );
    expect(rows[0]).toMatchObject({ locked_by: r.adminId });
    expect(rows[0]!.locked_at).toBeInstanceOf(Date);
    const audit = await owner.query<{ actor_id: string; before_json: unknown; after_json: unknown }>(
      `SELECT actor_id, before_json, after_json FROM audit_event WHERE entity_id = $1 AND action = 'reservation.lock'`,
      [web.id],
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]).toMatchObject({
      actor_id: r.adminId,
      before_json: { state: 'provisional', locked: false },
      after_json: { state: 'final', locked: true },
    });
    const again = await send('post', `/assignments/${web.assignment!.id}/lock`, { version: locked.version });
    expect(Reservation.parse(again.body).version).toBe(locked.version);
  });

  it('a locked table fixes the stay: moving, a new time or party size is 409 ASSIGNMENT_LOCKED; a note is fine', async () => {
    let current = await book({ date: '2026-10-05', time: '20:00', seat: seat(r.k1) });
    current = Reservation.parse(
      (await send('post', `/assignments/${current.assignment!.id}/lock`, { version: current.version })).body,
    );
    for (const change of [
      { seat: seat(r.k2) },
      { time: '20:30' },
      { partySize: 3 },
      { seat: { type: 'zone', id: r.kamer.id } },
    ]) {
      const refused = await patch(current, change);
      expect(refused.status, JSON.stringify(change)).toBe(409);
      expect(errorOf(refused).code).toBe('ASSIGNMENT_LOCKED');
    }
    const noted = await patch(current, { note: 'Raamtafel' });
    expect(noted.status).toBe(200);
    current = ReservationResult.parse(noted.body).reservation;
    expect(current.assignment).toMatchObject({ locked: true });
    const unlocked = await send('post', `/assignments/${current.assignment!.id}/unlock`, { version: current.version });
    expect(unlocked.status).toBe(200);
    current = Reservation.parse(unlocked.body);
    expect(current.assignment).toMatchObject({ locked: false, state: 'final' });
    const moved = await patch(current, { seat: seat(r.k2) });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    const audit = await owner.query('SELECT 1 FROM audit_event WHERE entity_id = $1 AND action = $2', [
      current.id,
      'reservation.unlock',
    ]);
    expect(audit.rows).toHaveLength(1);
  });

  it('a stale version is 409; an ended or unknown assignment is 404; cancelling a locked booking frees the table', async () => {
    const res = await book({ date: '2026-10-05', time: '17:00', seat: seat(r.s2) });
    const stale = await send('post', `/assignments/${res.assignment!.id}/lock`, { version: res.version + 3 });
    expect(stale.status).toBe(409);
    expect(errorOf(stale).code).toBe('STALE_VERSION');
    const locked = Reservation.parse(
      (await send('post', `/assignments/${res.assignment!.id}/lock`, { version: res.version })).body,
    );
    const cancelled = await send('post', `/reservations/${res.id}/cancel`, { version: locked.version });
    expect(cancelled.status).toBe(200);
    expect(Reservation.parse(cancelled.body)).toMatchObject({ seatId: null, assignment: null });
    const ended = await send('post', `/assignments/${res.assignment!.id}/unlock`, { version: locked.version + 1 });
    expect(ended.status).toBe(404);
    const unknown = await send('post', '/assignments/00000000-0000-4000-8000-000000000000/lock', { version: 1 });
    expect(unknown.status).toBe(404);
    const malformed = await send('post', '/assignments/not-a-uuid/lock', { version: 1 });
    expect(malformed.status).toBe(404);
  });
});

describe('the "to be assigned" work list (interpretation 7)', () => {
  it('a range of business dates: only live bookings without a table, by arrival', async () => {
    const a = await book({ date: '2026-10-06', time: '20:00', seat: { type: 'zone', id: r.kamer.id } });
    const b = await book({ date: '2026-10-07', time: '18:00', seat: { type: 'zone', id: r.serre.id } });
    await book({ date: '2026-10-07', time: '19:00', seat: seat(r.k1) });
    const gone = await book({ date: '2026-10-07', time: '19:30', seat: { type: 'zone', id: r.kamer.id } });
    await send('post', `/reservations/${gone.id}/cancel`, { version: gone.version });
    await book({ date: '2026-10-09', time: '19:00', seat: { type: 'zone', id: r.kamer.id } });
    const res = await send('get', '/reservations?from=2026-10-06&to=2026-10-08&unassigned=true');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(ReservationList.parse(res.body).items.map((item) => item.id)).toEqual([a.id, b.id]);
  });

  it('one service of one business date, its arrivals after midnight included', async () => {
    // Tuesday 13 October: dinner at 19:00, and 00:15 on Wednesday in the late service.
    const dinner = await book({ date: '2026-10-13', time: '19:00', seat: { type: 'zone', id: r.kamer.id } });
    const late = await book({ date: '2026-10-14', time: '00:15', seat: { type: 'zone', id: r.serre.id } });
    expect(late.businessDate).toBe('2026-10-13');
    const of = async (serviceId: string) =>
      ReservationList.parse(
        (await send('get', `/reservations?businessDate=2026-10-13&serviceId=${serviceId}&unassigned=true`)).body,
      ).items.map((item) => item.id);
    expect(await of(r.lateId)).toEqual([late.id]);
    expect(await of(r.dinnerIds[2]!)).toEqual([dinner.id]);
  });

  it('a range is from ≤ to and at most 14 days; a service needs one business date', async () => {
    for (const query of [
      'from=2026-10-08&to=2026-10-06',
      'from=2026-10-01&to=2026-10-15',
      'from=2026-10-01',
      'businessDate=2026-10-01&from=2026-10-01&to=2026-10-02',
      'from=2026-10-01&to=2026-10-02&serviceId=00000000-0000-4000-8000-000000000000',
    ]) {
      expect((await send('get', `/reservations?${query}`)).status, query).toBe(422);
    }
    expect((await send('get', '/reservations?from=2026-10-01&to=2026-10-14')).status).toBe(200);
  });
});

describe('walk-ins (DR-71 d, interpretation 8)', () => {
  it('the free seats now: arrival rounded down to the slot, the stay for the party, best first, at most six', async () => {
    const res = await send('get', '/walk-ins/options?partySize=2');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const options = WalkInOptions.parse(res.body);
    expect(options).toMatchObject({ date: TODAY, time: '19:30', durationMinutes: 90, reasons: [] });
    expect(options.items.map((item) => item.label)).toEqual(['S1', 'S2', 'K1', 'K2', 'S1+S2']);
    expect(options.items[0]!.best).toBe(true);
  });

  it('a walk-in without a name is seated now at the best free table: final, source walkin, audited', async () => {
    const res = await send('post', '/walk-ins', { partySize: 2 });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const walkIn = ReservationResult.parse(res.body).reservation;
    expect(walkIn).toMatchObject({
      date: TODAY,
      time: '19:30',
      businessDate: TODAY,
      durationMinutes: 90,
      partySize: 2,
      channel: 'counter',
      source: 'walkin',
      guest: null,
      bookingStatus: 'confirmed',
      visitStatus: 'seated',
      seatId: r.s1.id,
    });
    expect(walkIn.assignment).toMatchObject({ state: 'final', origin: 'staff', locked: false });
    expect(walkIn.arrivedAt).toBe(clock.now().toISOString());
    const audit = await owner.query('SELECT 1 FROM audit_event WHERE entity_id = $1 AND action = $2', [
      walkIn.id,
      'reservation.create',
    ]);
    expect(audit.rows).toHaveLength(1);
    const next = WalkInOptions.parse((await send('get', '/walk-ins/options?partySize=2')).body);
    expect(next.items.map((item) => item.label)).toEqual(['S2', 'K1', 'K2']);
  });

  it('staff may name the table and a name and phone; a phone without a name is refused', async () => {
    const res = await send('post', '/walk-ins', {
      partySize: 3,
      seat: seat(r.k1),
      guest: { name: 'Familie Mulder', phone: '06 87654321' },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(ReservationResult.parse(res.body).reservation).toMatchObject({
      seatId: r.k1.id,
      guest: { name: 'Familie Mulder', phone: '+31687654321' },
    });
    const nameless = await send('post', '/walk-ins', { partySize: 2, guest: { phone: '0612345678' } });
    expect(nameless.status).toBe(422);
  });

  it('nothing free for the party is 422 no-table (the waitlist is the way on); walk-ins off refuses both routes', async () => {
    const big = await send('post', '/walk-ins', { partySize: 9 });
    expect(big.status).toBe(422);
    expect(errorOf(big).details).toEqual([{ field: 'seatId', code: 'no-table' }]);
    const noOptions = WalkInOptions.parse((await send('get', '/walk-ins/options?partySize=9')).body);
    expect(noOptions.items).toEqual([]);
    await walkIns(false);
    try {
      for (const res of [
        await send('get', '/walk-ins/options?partySize=2'),
        await send('post', '/walk-ins', { partySize: 2 }),
      ]) {
        expect(res.status).toBe(422);
        expect(errorOf(res).details).toEqual([{ field: 'walkins', code: 'off' }]);
      }
    } finally {
      await walkIns(true);
    }
  });
});
