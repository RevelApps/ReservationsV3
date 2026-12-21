import type { INestApplication } from '@nestjs/common';
import {
  ErrorEnvelope,
  LocationSettings,
  ManageView,
  MonthAvailability,
  PublicLocation,
  PublicReservationResult,
  Reservation,
  ReservationResult,
  ReservationType,
} from '@guestit/contracts';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// DR-191 (K) — a date period and a visibility per reservation type, against a
// real database.
//
// Period: `validFrom` / `validUntil`, both inclusive, on the location's
// calendar; null = no limit. Availability, the booking page and the staff
// check apply it through the one engine (`type-period`); staff may book
// outside it as an override with a reason, audited. Bookings that already
// carry the type stay valid and visible.
//
// Visibility: `staff` types never reach a guest (page, availability, holds,
// bookings: 422 `reservationTypeId` `unknown`, also in a hand-made request),
// always the staff form; they do not count for the widget's type question.
//
// The restaurant (capacity-setup.ts): dinner every day 17:00–22:00,
// Europe/Amsterdam. The clock stands on Thursday 24 September 2026, 12:00.
// Summer time ends on Sunday 25 October 2026.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
let w: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const SLUG = 'pub-tpv-a';
const W_SLUG = 'pub-tpv-w';
let ips = 0;

const err = (res: request.Response) => ErrorEnvelope.parse(res.body).error;

function guest() {
  const ip = `198.51.100.${(ips += 1)}`;
  const server = () => request(app.getHttpServer());
  return {
    get: (path: string) => server().get(path).set('X-Forwarded-For', ip),
    post: (path: string, body: object) => server().post(path).set('X-Forwarded-For', ip).set(idempotency()).send(body),
  };
}

const send = (at: Restaurant, method: 'get' | 'post' | 'put' | 'patch', path: string, payload?: object) =>
  method === 'get'
    ? at.admin.send('get', path)
    : at.admin.send(method, path, payload ?? {}, { headers: idempotency() });

type Period = { validFrom?: string | null; validUntil?: string | null };

async function addType(
  at: Restaurant,
  name: string,
  period: Period = {},
  visibility?: 'public' | 'staff',
): Promise<ReservationType> {
  const res = await send(at, 'post', at.path('/reservation-types'), {
    name,
    colour: '#a8761f',
    active: true,
    availability: { zoneIds: [], days: [], ...period },
    ...(visibility ? { visibility } : {}),
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return ReservationType.parse(res.body);
}

async function putType(at: Restaurant, type: ReservationType, changes: Record<string, unknown>) {
  const { name, colour, active, version } = type;
  const res = await send(at, 'put', at.path(`/reservation-types/${type.id}`), {
    name,
    colour,
    active,
    version,
    ...changes,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return ReservationType.parse(res.body);
}

const book = (at: Restaurant, body: Record<string, unknown>) =>
  send(at, 'post', at.path('/reservations'), {
    time: '19:00',
    partySize: 2,
    channel: 'counter',
    seat: { type: 'zone', id: at.kamer.id },
    ...body,
  });

async function booked(at: Restaurant, body: Record<string, unknown>): Promise<ReservationResult> {
  const res = await book(at, body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return ReservationResult.parse(res.body);
}

async function staffMonth(type: string): Promise<Record<string, string>> {
  const res = await send(r, 'get', r.path(`/availability/month?month=2026-10&pax=2&channel=counter&type=${type}`));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return Object.fromEntries(MonthAvailability.parse(res.body).days.map((d) => [d.date, d.status]));
}

async function setAsk(at: Restaurant, on: boolean): Promise<request.Response> {
  const {
    locationId: _l,
    inherited,
    ...local
  } = LocationSettings.parse((await send(at, 'get', at.path('/settings'))).body);
  const overrides = Object.fromEntries(
    Object.entries(inherited).map(([key, v]) => [key, v.source === 'location' ? v.value : null]),
  );
  return send(at, 'put', at.path('/settings'), { ...local, overrides, widgetAskReservationType: on });
}

const publicBooking = (extra: Record<string, unknown> = {}) => ({
  date: '2026-10-02',
  time: '19:00',
  partySize: 2,
  language: 'nl',
  guest: { name: 'Sanne de Vries', email: `sanne-${(ips += 1)}@example.test`, phone: '+31 6 1234 5678' },
  ...extra,
});

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'tpv-a');
  w = await restaurant(app, 'tpv-w');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  delete process.env.TRUST_PROXY;
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('a period per type', () => {
  it('is saved, returned and audited; left out keeps it; cleared with null; an end before the start is refused', async () => {
    const plain = await addType(r, 'Diner');
    expect(plain.availability.validFrom ?? null).toBeNull();
    expect(plain.availability.validUntil ?? null).toBeNull();
    expect(plain.visibility).toBe('public');

    const set = await putType(r, plain, {
      availability: { zoneIds: [], days: [], validFrom: '2026-12-25', validUntil: '2026-12-26' },
    });
    expect(set.availability).toMatchObject({ validFrom: '2026-12-25', validUntil: '2026-12-26' });
    const { rows } = await owner.query<{ after: { availability: Period } }>(
      `SELECT after_json AS after FROM audit_event WHERE action = 'reservationtype.update' AND entity_id = $1`,
      [plain.id],
    );
    expect(rows.some((row) => row.after.availability.validUntil === '2026-12-26')).toBe(true);

    // Left out: unchanged.
    const kept = await putType(r, set, { name: 'Kerstdiner' });
    expect(kept.availability).toMatchObject({ validFrom: '2026-12-25', validUntil: '2026-12-26' });
    // Null clears one side.
    const open = await putType(r, kept, { availability: { zoneIds: [], days: [], validFrom: null } });
    expect(open.availability).toMatchObject({ validFrom: null, validUntil: '2026-12-26' });

    const { name, colour, active, version } = open;
    const bad = await send(r, 'put', r.path(`/reservation-types/${open.id}`), {
      name,
      colour,
      active,
      version,
      availability: { zoneIds: [], days: [], validFrom: '2026-12-27', validUntil: '2026-12-26' },
    });
    expect(bad.status).toBe(422);

    // Review round 2: one side sent, checked with the stored other side — 422, never the database's CHECK (500).
    const partly = (type: ReservationType, period: Period) =>
      send(r, 'put', r.path(`/reservation-types/${type.id}`), {
        name: type.name,
        colour: type.colour,
        active: type.active,
        version: type.version,
        availability: { zoneIds: [], days: [], ...period },
      });
    // Stored: no start, until 26 December. Only a start after it is sent.
    const late = await partly(open, { validFrom: '2026-12-27' });
    expect(late.status, JSON.stringify(late.body)).toBe(422);
    expect(err(late).details).toEqual([{ field: 'availability.validUntil', code: 'custom' }]);
    // Stored: 25–26 December. Only an end before the start is sent.
    const both = await putType(r, open, { availability: { zoneIds: [], days: [], validFrom: '2026-12-25' } });
    const early = await partly(both, { validUntil: '2026-12-24' });
    expect(early.status, JSON.stringify(early.body)).toBe(422);
    expect(err(early).details).toEqual([{ field: 'availability.validUntil', code: 'custom' }]);
    // A start on the stored end is fine.
    expect((await partly(both, { validFrom: '2026-12-26' })).status).toBe(200);
  });

  it('both boundary days are offered, the day before and the day after are not', async () => {
    const type = await addType(r, 'Oktoberweek', { validFrom: '2026-10-05', validUntil: '2026-10-09' });
    const month = await staffMonth(type.id);
    expect(month['2026-10-04']).toBe('closed');
    expect(month['2026-10-05']).toBe('bookable');
    expect(month['2026-10-09']).toBe('bookable');
    expect(month['2026-10-10']).toBe('closed');

    expect((await book(r, { date: '2026-10-05', reservationTypeId: type.id })).status).toBe(201);
    expect((await book(r, { date: '2026-10-09', reservationTypeId: type.id })).status).toBe(201);
    for (const date of ['2026-10-04', '2026-10-10']) {
      const refused = await book(r, { date, reservationTypeId: type.id });
      expect(refused.status).toBe(422);
      expect(err(refused).details).toEqual([{ field: 'time', code: 'type-period' }]);
    }
  });

  it('a one-day period on the day summer time ends (25 October) holds for that whole local day', async () => {
    const type = await addType(r, 'Wintertijd', { validFrom: '2026-10-25', validUntil: '2026-10-25' });
    const month = await staffMonth(type.id);
    expect(month['2026-10-24']).toBe('closed');
    expect(month['2026-10-25']).toBe('bookable');
    expect(month['2026-10-26']).toBe('closed');
    expect((await book(r, { date: '2026-10-25', time: '17:00', reservationTypeId: type.id })).status).toBe(201);
    expect((await book(r, { date: '2026-10-25', time: '21:30', reservationTypeId: type.id })).status).toBe(201);
    expect((await book(r, { date: '2026-10-26', time: '17:00', reservationTypeId: type.id })).status).toBe(422);
  });

  it('a type without a period behaves exactly as before', async () => {
    const type = await addType(r, 'Altijd');
    const month = await staffMonth(type.id);
    expect(Object.values(month).every((status) => status !== 'closed')).toBe(true);
    expect((await book(r, { date: '2026-10-31', reservationTypeId: type.id })).status).toBe(201);
  });

  it('staff book outside the period with a reason, audited as an override', async () => {
    const type = await addType(r, 'Kerstmenu', { validFrom: '2026-12-25', validUntil: '2026-12-26' });
    const override = { codes: ['type-period'], reason: 'Vaste gast, wil het kerstmenu eerder' };
    const done = await booked(r, { date: '2026-10-14', reservationTypeId: type.id, override });
    expect(done.overridden).toEqual(['type-period']);
    const { rows } = await owner.query<{ after: { codes: string[]; reason: string } }>(
      `SELECT after_json AS after FROM audit_event WHERE action = 'capacity.override' AND entity_id = $1`,
      [done.reservation.id],
    );
    expect(rows[0]!.after.codes).toEqual(['type-period']);
    expect(rows[0]!.after.reason).toBe(override.reason);
  });

  it('after validUntil the type leaves the booking page; bookings that carry it stay valid and visible', async () => {
    expect((await setAsk(r, true)).status).toBe(200);
    const type = await addType(r, 'Najaar');
    const listed = PublicLocation.parse((await guest().get(`/public/book/${SLUG}`)).body);
    expect(listed.reservationTypes!.map((t) => t.id)).toContain(type.id);
    const existing = await booked(r, { date: '2026-10-16', reservationTypeId: type.id });

    // The period ends before today (24 September) and before the booking's date.
    const ended = await putType(r, type, { availability: { zoneIds: [], days: [], validUntil: '2026-09-23' } });
    const page = PublicLocation.parse((await guest().get(`/public/book/${SLUG}`)).body);
    expect((page.reservationTypes ?? []).map((t) => t.id)).not.toContain(ended.id);
    const online = await guest().post(
      `/public/book/${SLUG}/reservations`,
      publicBooking({ date: '2026-10-16', time: '20:00', reservationTypeId: ended.id }),
    );
    expect(online.status).toBe(422);
    expect(err(online).details).toEqual([{ field: 'time', code: 'type-period' }]);

    const stored = Reservation.parse((await send(r, 'get', r.path(`/reservations/${existing.reservation.id}`))).body);
    expect(stored.reservationTypeId).toBe(ended.id);
    expect(stored.bookingStatus).toBe('confirmed');
    // An edit that does not move the booking still saves.
    const edited = await send(r, 'patch', r.path(`/reservations/${stored.id}`), {
      version: stored.version,
      patch: { partySize: 3 },
    });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect((await setAsk(r, false)).status).toBe(200);
  });
});

describe('the type question after the only type ends (review round 2)', () => {
  it('a date after the end books without a type, a date inside it still needs one — as the widget asks', async () => {
    const e = await restaurant(app, 'tpv-e');
    // Today is 24 September; the only type ends tomorrow.
    await addType(e, 'Nazomer', { validUntil: '2026-09-25' });
    expect((await setAsk(e, true)).status).toBe(200);
    const g = guest();
    const inside = await g.post('/public/book/pub-tpv-e/reservations', publicBooking({ date: '2026-09-25' }));
    expect(inside.status).toBe(422);
    expect(err(inside).details).toEqual([{ field: 'reservationTypeId', code: 'required' }]);
    const after = await g.post('/public/book/pub-tpv-e/reservations', publicBooking({ date: '2026-10-01' }));
    expect(after.status, JSON.stringify(after.body)).toBe(201);
  });
});

describe('a staff-only type', () => {
  it('never reaches a guest; the widget question needs a public type; staff book it; the manage page names it', async () => {
    const party = await addType(w, 'Besloten feest', {}, 'staff');
    expect(party.visibility).toBe('staff');
    // Only a staff type: the question cannot be switched on.
    const needed = await setAsk(w, true);
    expect(needed.status).toBe(422);
    expect(err(needed).details).toEqual([{ field: 'widgetAskReservationType', code: 'reservation_type_needed' }]);

    const diner = await addType(w, 'Diner');
    expect((await setAsk(w, true)).status).toBe(200);
    const page = PublicLocation.parse((await guest().get(`/public/book/${W_SLUG}`)).body);
    expect(page.reservationTypes!.map((t) => t.id)).toEqual([diner.id]);
    expect(JSON.stringify(page)).not.toContain('Besloten feest');

    // A hand-made request with the staff type: 422 everywhere a guest can send one.
    const g = guest();
    for (const path of [
      `/public/book/${W_SLUG}/availability?date=2026-10-02&pax=2&type=${party.id}`,
      `/public/book/${W_SLUG}/availability/month?month=2026-10&pax=2&type=${party.id}`,
    ]) {
      const res = await g.get(path);
      expect(res.status, path).toBe(422);
      expect(err(res).details).toEqual([{ field: 'reservationTypeId', code: 'unknown' }]);
    }
    const hold = await g.post(`/public/book/${W_SLUG}/holds`, {
      date: '2026-10-02',
      time: '19:00',
      partySize: 2,
      reservationTypeId: party.id,
    });
    expect(hold.status).toBe(422);
    expect(err(hold).details).toEqual([{ field: 'reservationTypeId', code: 'unknown' }]);
    const create = await g.post(`/public/book/${W_SLUG}/reservations`, publicBooking({ reservationTypeId: party.id }));
    expect(create.status).toBe(422);
    expect(err(create).details).toEqual([{ field: 'reservationTypeId', code: 'unknown' }]);

    // Staff book it.
    expect((await book(w, { date: '2026-10-03', reservationTypeId: party.id })).status).toBe(201);

    // A guest booking that staff later give the staff type: the manage page no longer names a type, since a
    // staff-only type's name is internal (DR-191 K, review 2026-12-19).
    const online = await g.post(
      `/public/book/${W_SLUG}/reservations`,
      publicBooking({ time: '18:00', reservationTypeId: diner.id }),
    );
    expect(online.status, JSON.stringify(online.body)).toBe(201);
    const created = PublicReservationResult.parse(online.body).reservation;
    const token = created.manageUrl.slice(created.manageUrl.lastIndexOf('/') + 1);
    const before = await guest().get(`/manage/${token}`);
    expect(ManageView.parse(before.body).reservation.reservationType).toBe('Diner');
    const current = Reservation.parse((await send(w, 'get', w.path(`/reservations/${created.id}`))).body);
    const moved = await send(w, 'patch', w.path(`/reservations/${created.id}`), {
      version: current.version,
      patch: { reservationTypeId: party.id },
    });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    const manage = await guest().get(`/manage/${token}`);
    expect(manage.status).toBe(200);
    expect(ManageView.parse(manage.body).reservation.reservationType).toBeNull();
    expect(JSON.stringify(manage.body)).not.toContain('Besloten feest');
    // The guest's change page still finds times for that reservation's own type.
    const times = await guest().get(`/manage/${token}/availability?date=2026-10-09&pax=2`);
    expect(times.status, JSON.stringify(times.body)).toBe(200);

    // The last public type becoming staff-only: the page lists none and a booking needs no type.
    await putType(w, diner, { visibility: 'staff' });
    const after = await guest().get(`/public/book/${W_SLUG}`);
    expect(Object.keys(after.body)).not.toContain('reservationTypes');
    const plain = await guest().post(`/public/book/${W_SLUG}/reservations`, publicBooking({ time: '20:30' }));
    expect(plain.status, JSON.stringify(plain.body)).toBe(201);
  });
});
