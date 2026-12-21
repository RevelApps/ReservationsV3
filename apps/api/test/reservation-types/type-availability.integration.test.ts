import type { INestApplication } from '@nestjs/common';
import {
  DayAvailability,
  ErrorEnvelope,
  LocationSettings,
  FeasibleList,
  Hold,
  MonthAvailability,
  PublicHold,
  PublicLocation,
  Reservation,
  ReservationResult,
  ReservationType,
} from '@guestit/contracts';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { createStaff } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// FEAT-020 — reservation type availability (register DR-139, DR-151) against a
// real database: a type limits its weekdays, its arrival window per weekday
// and its zones; the one engine applies them to the booking page, the staff
// desk, holds, the seat list and changes; staff with reservation.overbook may
// override with a reason, audited; editing a rule never touches a reservation.
//
// The restaurant (capacity-setup.ts): dinner every day 17:00–22:00, zones
// Kamer (K1, K2) and Serre (S1, S2, S1+S2), Europe/Amsterdam. The clock stands
// on Thursday 24 September 2026, 12:00. Wednesday 30 September, Tuesday
// 29 September, Saturday 3 October.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
let other: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const SLUG = 'pub-tav-a';
const TUE = '2026-09-29';
const WED = '2026-09-30';
const SAT = '2026-10-03';
let ips = 0;

const send = (method: 'get' | 'post' | 'put' | 'patch', path: string, payload?: object) =>
  method === 'get' ? r.admin.send('get', path) : r.admin.send(method, path, payload ?? {}, { headers: idempotency() });
const err = (res: request.Response) => ErrorEnvelope.parse(res.body).error;

function guest() {
  const ip = `198.51.100.${(ips += 1)}`;
  const server = () => request(app.getHttpServer());
  return {
    get: (path: string) => server().get(path).set('X-Forwarded-For', ip),
    post: (path: string, body: object) => server().post(path).set('X-Forwarded-For', ip).set(idempotency()).send(body),
  };
}

type Availability = ReservationType['availability'];
const weekdays = (from: string | null, until: string | null, ...days: number[]) =>
  days.map((weekday) => ({ weekday, from, until }));

async function addType(name: string, availability?: Availability): Promise<ReservationType> {
  const res = await send('post', r.path('/reservation-types'), {
    name,
    colour: '#a8761f',
    active: true,
    ...(availability ? { availability } : {}),
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return ReservationType.parse(res.body);
}

async function putAvailability(type: ReservationType, availability: Availability): Promise<request.Response> {
  const { name, colour, active, version } = type;
  return send('put', r.path(`/reservation-types/${type.id}`), { name, colour, active, version, availability });
}

const book = (body: Record<string, unknown>) =>
  send('post', r.path('/reservations'), {
    date: TUE,
    time: '19:00',
    partySize: 2,
    channel: 'counter',
    seat: { type: 'zone', id: r.kamer.id },
    ...body,
  });

async function booked(body: Record<string, unknown>): Promise<ReservationResult> {
  const res = await book(body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return ReservationResult.parse(res.body);
}

const reload = async (id: string) => Reservation.parse((await send('get', r.path(`/reservations/${id}`))).body);
const patch = (reservation: Reservation, changes: Record<string, unknown>, override?: object) =>
  send('patch', r.path(`/reservations/${reservation.id}`), {
    version: reservation.version,
    patch: { ...changes, ...(override ? { override } : {}) },
  });

/** "Select reservation type" on the booking page (block B29), through the settings as staff switch it. */
async function askForType(): Promise<void> {
  const { locationId: _l, inherited, ...local } = LocationSettings.parse((await send('get', r.path('/settings'))).body);
  const overrides = Object.fromEntries(
    Object.entries(inherited).map(([key, v]) => [key, v.source === 'location' ? v.value : null]),
  );
  const res = await send('put', r.path('/settings'), { ...local, overrides, widgetAskReservationType: true });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

async function staffMonth(type: string | null, channel = 'counter'): Promise<Record<string, string>> {
  const res = await send(
    'get',
    r.path(`/availability/month?month=2026-10&pax=2&channel=${channel}${type ? `&type=${type}` : ''}`),
  );
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return Object.fromEntries(MonthAvailability.parse(res.body).days.map((d) => [d.date, d.status]));
}

async function publicDay(date: string, type?: string): Promise<string[]> {
  const res = await guest().get(`/public/book/${SLUG}/availability?date=${date}&pax=2${type ? `&type=${type}` : ''}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return DayAvailability.parse(res.body).slots.map((slot) => slot.time);
}

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'tav-a');
  other = await restaurant(app, 'tav-b');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  delete process.env.TRUST_PROXY;
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('the rules on a type (item 1)', () => {
  it('are saved, returned, versioned and audited; no rules is the default', async () => {
    const plain = await addType('Diner');
    expect(plain.availability).toEqual({ zoneIds: [], days: [], validFrom: null, validUntil: null });
    const res = await putAvailability(plain, {
      zoneIds: [r.serre.id],
      days: [...weekdays(null, '19:30', 1, 2, 3, 4, 5), ...weekdays('17:30', '20:00', 6, 7)],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const saved = ReservationType.parse(res.body);
    expect(saved.version).toBe(plain.version + 1);
    expect(saved.availability.zoneIds).toEqual([r.serre.id]);
    expect(saved.availability.days.find((d) => d.weekday === 6)).toEqual({ weekday: 6, from: '17:30', until: '20:00' });
    const { rows } = await owner.query<{ after: { availability: Availability } }>(
      `SELECT after_json AS after FROM audit_event WHERE action = 'reservationtype.update' AND entity_id = $1`,
      [plain.id],
    );
    expect(rows.at(-1)!.after.availability.zoneIds).toEqual([r.serre.id]);
    // A change that leaves `availability` out keeps it.
    const { name, colour, active, version } = saved;
    const kept = await send('put', r.path(`/reservation-types/${plain.id}`), {
      name: 'Diner laat',
      colour,
      active,
      version,
    });
    expect(ReservationType.parse(kept.body).availability).toEqual(saved.availability);
    expect(name).toBe('Diner');
  });

  it('refuses another location’s zone, a window that ends before it starts and a weekday twice', async () => {
    const type = await addType('Proef');
    const foreign = await putAvailability(type, { zoneIds: [other.kamer.id], days: [] });
    expect(foreign.status).toBe(422);
    expect(err(foreign).details).toEqual([{ field: 'availability.zoneIds', code: 'unknown' }]);
    expect((await putAvailability(type, { zoneIds: [], days: weekdays('20:00', '19:00', 2) })).status).toBe(422);
    expect(
      (await putAvailability(type, { zoneIds: [], days: [...weekdays(null, null, 2), ...weekdays(null, null, 2)] }))
        .status,
    ).toBe(422);
  });
});

describe('weekdays (AC-1)', () => {
  it('a weekend type is closed on a Wednesday and open on Saturday for staff and guests alike', async () => {
    const weekend = await addType('Brunch weekend', { zoneIds: [], days: weekdays(null, null, 6, 7) });
    const staff = await staffMonth(weekend.id);
    expect(staff['2026-10-07']).toBe('closed');
    expect(staff[SAT]).toBe('bookable');
    // Without the type, the Wednesday is open as before.
    expect((await staffMonth(null))['2026-10-07']).toBe('bookable');

    await askForType();
    const page = PublicLocation.parse((await guest().get(`/public/book/${SLUG}`)).body);
    expect(page.reservationTypes!.find((t) => t.id === weekend.id)!.weekdays).toEqual([6, 7]);
    const month = MonthAvailability.parse(
      (await guest().get(`/public/book/${SLUG}/availability/month?month=2026-10&pax=2&type=${weekend.id}`)).body,
    );
    const statuses = Object.fromEntries(month.days.map((d) => [d.date, d.status]));
    expect(statuses['2026-10-07']).toBe('closed');
    expect(statuses[SAT]).toBe('bookable');

    const refused = await book({ date: WED, reservationTypeId: weekend.id });
    expect(refused.status).toBe(422);
    expect(err(refused).details).toEqual([{ field: 'time', code: 'type-day' }]);
    expect((await book({ date: SAT, reservationTypeId: weekend.id })).status).toBe(201);
  });
});

describe('the arrival window per weekday (AC-2, AC-6)', () => {
  it('weekdays until 19:30, weekend until 20:00: 19:45 is offered on Saturday, not on Tuesday', async () => {
    const kitchen = await addType('Shared dining', {
      zoneIds: [],
      days: [...weekdays(null, '19:30', 1, 2, 3, 4, 5), ...weekdays(null, '20:00', 6, 7)],
    });
    const tuesday = await publicDay(TUE, kitchen.id);
    expect(tuesday).not.toContain('19:45');
    expect(tuesday.at(-1)).toBe('19:30');
    expect(await publicDay(SAT, kitchen.id)).toContain('19:45');
    expect(await publicDay(TUE)).toContain('19:45');

    const late = await book({ time: '19:45', reservationTypeId: kitchen.id });
    expect(late.status).toBe(422);
    expect(err(late).details).toEqual([{ field: 'time', code: 'type-time' }]);
  });

  it('the booking page offers exactly the times the staff check accepts for the same input (one engine)', async () => {
    const kitchen = await addType('Chef’s table', {
      zoneIds: [r.serre.id],
      days: weekdays('18:00', '20:00', 2),
    });
    const offered = await publicDay(TUE, kitchen.id);
    const accepted: string[] = [];
    for (let minutes = 17 * 60; minutes <= 22 * 60; minutes += 15) {
      const time = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
      const { set } = await r.capacity.feasible(r.scope, {
        date: TUE,
        time,
        partySize: 2,
        channel: 'online',
        reservationTypeId: kitchen.id,
      });
      if (set.candidateReasons.length === 0 && set.feasible.some((seat) => !seat.warnings.includes('excluded'))) {
        accepted.push(time);
      }
    }
    expect(offered.length).toBeGreaterThan(0);
    expect(offered).toEqual(accepted);
    expect(offered[0]).toBe('18:00');
  });
});

describe('zones (AC-3) and overrides (AC-4)', () => {
  it('the guest’s table is chosen in an allowed zone; a staff choice elsewhere is refused naming the zone rule', async () => {
    const serre = await addType('Serre-diner', { zoneIds: [r.serre.id], days: [] });
    for (let i = 0; i < 2; i += 1) {
      const res = await guest().post(`/public/book/${SLUG}/holds`, {
        date: '2026-10-06',
        time: '19:00',
        partySize: 2,
        reservationTypeId: serre.id,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      const held = PublicHold.parse(res.body);
      const { rows } = await owner.query<{ zone_id: string }>('SELECT zone_id FROM capacity_hold WHERE id = $1', [
        held.id,
      ]);
      expect(rows[0]!.zone_id).toBe(r.serre.id);
    }
    const table = await book({ seat: { type: 'table', id: r.k1.id }, reservationTypeId: serre.id });
    expect(table.status).toBe(422);
    expect(err(table).details).toEqual([{ field: 'seatId', code: 'type-zone' }]);
    const zone = await book({ seat: { type: 'zone', id: r.kamer.id }, reservationTypeId: serre.id });
    expect(err(zone).details).toEqual([{ field: 'zoneId', code: 'type-zone' }]);

    // The seat list for a reservation of the type offers the Serre only.
    const { reservation } = await booked({
      date: '2026-10-08',
      seat: { type: 'zone', id: r.serre.id },
      reservationTypeId: serre.id,
    });
    const list = await send('post', r.path('/assignments/feasible'), { reservationId: reservation.id });
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    const seats = FeasibleList.parse(list.body).items;
    expect(seats.length).toBeGreaterThan(0);
    expect(seats.every((seat) => seat.zoneId === r.serre.id)).toBe(true);
  });

  it('a permitted user overrides with a reason; the audit names the rule; without the permission it is refused', async () => {
    const serre = await addType('Serre-lunch', { zoneIds: [r.serre.id], days: weekdays(null, null, 6) });
    const override = { codes: ['type-zone', 'type-day'], reason: 'Vaste gast, wil bij het raam' };
    const done = await booked({
      date: '2026-10-13',
      seat: { type: 'table', id: r.k2.id },
      reservationTypeId: serre.id,
      override,
    });
    expect(done.overridden.sort()).toEqual(['type-day', 'type-zone']);
    const { rows } = await owner.query<{ after: { codes: string[]; reason: string } }>(
      `SELECT after_json AS after FROM audit_event WHERE action = 'capacity.override' AND entity_id = $1`,
      [done.reservation.id],
    );
    expect(rows[0]!.after.codes.sort()).toEqual(['type-day', 'type-zone']);
    expect(rows[0]!.after.reason).toBe(override.reason);

    const user = await createStaff(app);
    await grant(app, user.id, { organisationId: r.scope.organisationId, locationId: r.scope.locationId }, 'host');
    const host = await signIn(app, user.email);
    const refused = await host.send(
      'post',
      r.path('/reservations'),
      {
        date: '2026-10-13',
        time: '20:00',
        partySize: 2,
        channel: 'counter',
        seat: { type: 'table', id: r.k1.id },
        reservationTypeId: serre.id,
        override,
      },
      { headers: idempotency() },
    );
    expect(refused.status).toBe(403);
  });
});

describe('existing reservations (AC-5) and changes', () => {
  it('editing a rule changes no reservation; an unrelated edit still saves; a move must meet the rule', async () => {
    const type = await addType('Tasting');
    const { reservation } = await booked({ date: WED, time: '21:00', reservationTypeId: type.id });
    const before = await reload(reservation.id);
    const res = await putAvailability(type, { zoneIds: [r.serre.id], days: weekdays(null, '20:00', 6) });
    expect(res.status).toBe(200);
    const after = await reload(reservation.id);
    expect(after).toEqual(before);

    // The party size changes without moving the arrival or the seat: the new rule does not stand in the way.
    const bigger = await patch(after, { partySize: 3 });
    expect(bigger.status, JSON.stringify(bigger.body)).toBe(200);
    const moved = await patch(await reload(reservation.id), { time: '21:30' });
    expect(moved.status).toBe(422);
    expect(err(moved).details).toEqual([{ field: 'time', code: 'type-day' }]);
  });

  it('giving a reservation a type its day does not allow is refused, or overridden with a reason', async () => {
    const weekend = await addType('Weekendmenu', { zoneIds: [], days: weekdays(null, null, 6, 7) });
    const { reservation } = await booked({ date: WED, time: '18:00' });
    const refused = await patch(reservation, { reservationTypeId: weekend.id });
    expect(refused.status).toBe(422);
    expect(err(refused).details).toEqual([{ field: 'time', code: 'type-day' }]);
    const overridden = await patch(
      reservation,
      { reservationTypeId: weekend.id },
      { codes: ['type-day'], reason: 'Op verzoek' },
    );
    expect(overridden.status, JSON.stringify(overridden.body)).toBe(200);
    expect(ReservationResult.parse(overridden.body).overridden).toEqual(['type-day']);
    expect((await reload(reservation.id)).reservationTypeId).toBe(weekend.id);
  });

  it('a hold for a type on a day it is not offered is refused', async () => {
    const weekend = await addType('Zondagbrunch', { zoneIds: [], days: weekdays(null, null, 7) });
    const res = await send('post', r.path('/holds'), {
      date: WED,
      time: '19:00',
      partySize: 2,
      zoneId: r.kamer.id,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    Hold.parse(res.body);
    const refused = await guest().post(`/public/book/${SLUG}/holds`, {
      date: WED,
      time: '19:00',
      partySize: 2,
      reservationTypeId: weekend.id,
    });
    expect(refused.status).toBe(422);
    expect(err(refused).details).toEqual([{ field: 'time', code: 'type-day' }]);
  });
});
