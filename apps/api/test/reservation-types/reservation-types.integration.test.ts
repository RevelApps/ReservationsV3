import type { INestApplication } from '@nestjs/common';
import {
  ErrorEnvelope,
  LocationSettings,
  ManageView,
  PublicLocation,
  PublicReservationResult,
  Reservation,
  ReservationList,
  ReservationResult,
  ReservationType,
  ReservationTypeCounts,
  ReservationTypeList,
} from '@guestit/contracts';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { createStaff } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B29 — reservation types and colours (RES-015; FEAT-003; decision B13;
// register DR-78) against a real database: the location's own list (add,
// rename, recolour, switch off, order; delete only while unused), the widget
// question that cannot be switched on without an active type, the type on
// staff bookings (optional, audited when changed), the list filter and the
// counts that agree with it, and the booking page: no key and no field while
// the question is off, a required choice of names only while it is on, a type
// switched off after the guest chose it still accepted, the name on the
// manage page. A type never changes capacity, duration or the table (P9).
//
// The restaurant (capacity-setup.ts): dinner every day 17:00–22:00;
// Europe/Amsterdam. The clock stands on Thursday 24 September 2026, 12:00.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
let other: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
let ips = 0;
const SLUG = 'pub-types-a';

const send = (method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, payload?: object) =>
  method === 'get' ? r.admin.send('get', path) : r.admin.send(method, path, payload ?? {}, { headers: idempotency() });
const err = (res: request.Response) => ErrorEnvelope.parse(res.body).error;

async function types(): Promise<ReservationType[]> {
  const res = await send('get', r.path('/reservation-types'));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return ReservationTypeList.parse(res.body).items;
}

async function addType(name: string, colour = '#a8761f', active = true): Promise<ReservationType> {
  const res = await send('post', r.path('/reservation-types'), { name, colour, active });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return ReservationType.parse(res.body);
}

async function putType(type: ReservationType, changes: Partial<ReservationType>): Promise<request.Response> {
  const { name, colour, active, version } = { ...type, ...changes };
  return send('put', r.path(`/reservation-types/${type.id}`), { name, colour, active, version });
}

async function settings(): Promise<LocationSettings> {
  return LocationSettings.parse((await send('get', r.path('/settings'))).body);
}

async function putAsk(on: boolean): Promise<request.Response> {
  const { locationId: _l, inherited, ...local } = await settings();
  const overrides = Object.fromEntries(
    Object.entries(inherited).map(([key, v]) => [key, v.source === 'location' ? v.value : null]),
  );
  return send('put', r.path('/settings'), { ...local, overrides, widgetAskReservationType: on });
}

async function book(body: Record<string, unknown>): Promise<request.Response> {
  return send('post', r.path('/reservations'), {
    date: '2026-10-01',
    time: '19:00',
    partySize: 2,
    channel: 'counter',
    seat: { type: 'zone', id: r.kamer.id },
    ...body,
  });
}

async function booked(body: Record<string, unknown>): Promise<Reservation> {
  const res = await book(body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return ReservationResult.parse(res.body).reservation;
}

async function reload(id: string): Promise<Reservation> {
  return Reservation.parse((await send('get', r.path(`/reservations/${id}`))).body);
}

async function list(query: string): Promise<Reservation[]> {
  const res = await send('get', r.path(`/reservations?${query}`));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return ReservationList.parse(res.body).items;
}

async function counts(from: string, to: string): Promise<ReservationTypeCounts> {
  const res = await send('get', r.path(`/reports/reservation-types?from=${from}&to=${to}`));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return ReservationTypeCounts.parse(res.body);
}

function guestClient() {
  const ip = `198.51.100.${(ips += 1)}`;
  const server = () => request(app.getHttpServer());
  return {
    get: (path: string) => server().get(path).set('X-Forwarded-For', ip),
    post: (path: string, body: object) => server().post(path).set('X-Forwarded-For', ip).set(idempotency()).send(body),
  };
}

const publicBooking = (extra: Record<string, unknown> = {}) => ({
  date: '2026-10-02',
  time: '19:00',
  partySize: 2,
  language: 'nl',
  guest: { name: 'Sanne de Vries', email: `sanne-${(ips += 1)}@example.test`, phone: '+31 6 1234 5678' },
  ...extra,
});

async function audit(action: string, entityId: string) {
  const { rows } = await owner.query<{ before: unknown; after: unknown; entity_type: string }>(
    `SELECT before_json AS before, after_json AS after, entity_type FROM audit_event WHERE organisation_id = $1 AND action = $2 AND entity_id = $3
     ORDER BY occurred_at`,
    [r.scope.organisationId, action, entityId],
  );
  return rows;
}

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  process.env.PUBLIC_BOOKING_BASE_URL = 'https://reserve.test.invalid/';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'types-a');
  other = await restaurant(app, 'types-b');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  delete process.env.TRUST_PROXY;
  delete process.env.PUBLIC_BOOKING_BASE_URL;
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('the location’s list of types (FEAT-003 C4, C8, C13; acceptance 3)', () => {
  it('adds, renames, recolours, switches off and orders; every change is audited', async () => {
    expect(await types()).toEqual([]);
    const lunch = await addType('Lunch', '#a8761f');
    expect(lunch).toMatchObject({ name: 'Lunch', colour: '#A8761F', active: true, position: 0, usage: 0, version: 1 });
    const drinks = await addType('Borrel', '#4D8A8C');
    expect(drinks.position).toBe(1);

    const renamed = await putType(lunch, { name: 'Lunch & brunch', colour: '#3E8E5A' });
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
    expect(ReservationType.parse(renamed.body)).toMatchObject({
      name: 'Lunch & brunch',
      colour: '#3E8E5A',
      version: 2,
    });
    // The version last read is required (optimistic locking).
    const stale = await putType(lunch, { name: 'Lunch' });
    expect(stale.status).toBe(409);
    expect(err(stale).code).toBe('STALE_VERSION');
    // One name per location, whatever the case.
    const taken = await send('post', r.path('/reservation-types'), { name: 'borrel', colour: '#000000', active: true });
    expect(taken.status).toBe(422);
    expect(err(taken).details).toEqual([{ field: 'name', code: 'taken' }]);

    const reordered = await send('put', r.path('/reservation-types/order'), { ids: [drinks.id, lunch.id] });
    expect(reordered.status, JSON.stringify(reordered.body)).toBe(200);
    expect(ReservationTypeList.parse(reordered.body).items.map((t) => t.name)).toEqual(['Borrel', 'Lunch & brunch']);
    const incomplete = await send('put', r.path('/reservation-types/order'), { ids: [drinks.id] });
    expect(incomplete.status).toBe(422);

    expect((await audit('reservationtype.create', lunch.id))[0]?.entity_type).toBe('reservation_type');
    expect(await audit('reservationtype.update', lunch.id)).toHaveLength(1);
  });

  it('FEAT-019: keeps a name per language; empty ones are dropped, and a change without them keeps them', async () => {
    const type = await addType('Proeverij');
    expect(type.translations).toEqual({});
    const res = await send('put', r.path(`/reservation-types/${type.id}`), {
      name: 'Proeverij',
      colour: type.colour,
      active: true,
      translations: { de: { name: ' Verkostung ' }, fr: { name: '' } },
      version: type.version,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const named = ReservationType.parse(res.body);
    expect(named.translations).toEqual({ de: { name: 'Verkostung' } });
    const renamed = ReservationType.parse((await putType(named, { name: 'Wijnproeverij' })).body);
    expect(renamed.translations).toEqual({ de: { name: 'Verkostung' } });
    const refused = await send('put', r.path(`/reservation-types/${type.id}`), {
      name: 'Wijnproeverij',
      colour: type.colour,
      active: true,
      translations: { es: { name: 'Cata' } },
      version: renamed.version,
    });
    expect(refused.status).toBe(422);
    expect((await send('delete', r.path(`/reservation-types/${type.id}`))).status).toBe(204);
  });

  it('a type no reservation carries can be deleted; a used one only switched off (acceptance 4; DR-78 c)', async () => {
    const unused = await addType('Proeverij', '#8A5A7A');
    expect((await send('delete', r.path(`/reservation-types/${unused.id}`))).status).toBe(204);
    expect((await types()).some((t) => t.id === unused.id)).toBe(false);
    expect(await audit('reservationtype.delete', unused.id)).toHaveLength(1);

    const shower = await addType('Baby shower', '#B5653A');
    const reservation = await booked({ reservationTypeId: shower.id });
    const refused = await send('delete', r.path(`/reservation-types/${shower.id}`));
    expect(refused.status).toBe(409);
    expect(err(refused).code).toBe('RESERVATION_TYPE_IN_USE');
    const current = (await types()).find((t) => t.id === shower.id)!;
    expect(current.usage).toBe(1);
    const off = await putType(current, { active: false });
    expect(off.status).toBe(200);
    // Switched off: it stays on its reservation, and a new booking cannot choose it.
    expect((await reload(reservation.id)).reservationTypeId).toBe(shower.id);
    const inactive = await book({ reservationTypeId: shower.id });
    expect(inactive.status).toBe(422);
    expect(err(inactive).details).toEqual([{ field: 'reservationTypeId', code: 'inactive' }]);
    // Switched on again (C4: activate).
    expect((await putType(ReservationType.parse(off.body), { active: true })).status).toBe(200);
  });

  it('floor staff see the list but cannot change it; another organisation’s location is not found', async () => {
    const user = await createStaff(app);
    await grant(
      app,
      user.id,
      { organisationId: r.scope.organisationId, locationId: r.scope.locationId },
      'floor_staff',
    );
    const floor = await signIn(app, user.email);
    expect((await floor.send('get', r.path('/reservation-types'))).status).toBe(200);
    const add = await floor.send(
      'post',
      r.path('/reservation-types'),
      { name: 'Stiekem', colour: '#000000', active: true },
      { headers: idempotency() },
    );
    expect(add.status).toBe(403);
    expect((await floor.send('get', r.path('/reports/reservation-types?from=2026-10-01&to=2026-10-01'))).status).toBe(
      403,
    );
    expect((await send('get', other.path('/reservation-types'))).status).toBe(404);
    const crossed = await send('post', other.path('/reservation-types'), {
      name: 'X',
      colour: '#000000',
      active: true,
    });
    expect(crossed.status).toBe(404);
  });
});

describe('the type on a staff booking (C9, C12; P7, P9; acceptance 4, 7, 8)', () => {
  it('may be empty; is stored; changes are audited with old and new value; capacity is untouched', async () => {
    const [drinks, lunch] = await types();
    const none = await booked({});
    expect(none.reservationTypeId).toBeNull();
    const typed = await booked({ reservationTypeId: drinks!.id, time: '19:30' });
    expect(typed.reservationTypeId).toBe(drinks!.id);

    const changed = await send('patch', r.path(`/reservations/${typed.id}`), {
      version: typed.version,
      patch: { reservationTypeId: lunch!.id },
    });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    const after = ReservationResult.parse(changed.body).reservation;
    expect(after.reservationTypeId).toBe(lunch!.id);
    // P9: the time, the stay, the zone and the table stay as they were.
    expect({ ...after, reservationTypeId: null, version: 0, updatedAt: '' }).toEqual({
      ...typed,
      reservationTypeId: null,
      version: 0,
      updatedAt: '',
    });
    expect(await audit('reservation.type_changed', typed.id)).toEqual([
      {
        before: { reservationTypeId: drinks!.id },
        after: { reservationTypeId: lunch!.id },
        entity_type: 'reservation',
      },
    ]);
    // A type change alone is not also logged as a general change.
    expect(await audit('reservation.update', typed.id)).toHaveLength(0);

    const cleared = await send('patch', r.path(`/reservations/${typed.id}`), {
      version: after.version,
      patch: { reservationTypeId: null, note: 'Verjaardag' },
    });
    expect(cleared.status).toBe(200);
    expect(ReservationResult.parse(cleared.body).reservation.reservationTypeId).toBeNull();
    expect(await audit('reservation.update', typed.id)).toHaveLength(1);
    expect(await audit('reservation.type_changed', typed.id)).toHaveLength(2);
  });

  it('a type of another location, or one that does not exist, is refused', async () => {
    const foreign = await other.admin.send(
      'post',
      other.path('/reservation-types'),
      { name: 'Elders', colour: '#000000', active: true },
      { headers: idempotency() },
    );
    expect(foreign.status).toBe(201);
    for (const id of [foreign.body.id as string, '00000000-0000-7000-8000-000000000002']) {
      const res = await book({ reservationTypeId: id });
      expect(res.status).toBe(422);
      expect(err(res).details).toEqual([{ field: 'reservationTypeId', code: 'unknown' }]);
    }
  });

  it('a reservation without a type lists, filters, edits and cancels normally (acceptance 8)', async () => {
    const plain = await booked({ date: '2026-10-03' });
    const edited = await send('patch', r.path(`/reservations/${plain.id}`), {
      version: plain.version,
      patch: { partySize: 3 },
    });
    expect(edited.status).toBe(200);
    expect((await list('businessDate=2026-10-03&type=none')).map((x) => x.id)).toContain(plain.id);
    const cancelled = await send('post', r.path(`/reservations/${plain.id}/cancel`), {});
    expect(cancelled.status).toBe(200);
  });
});

describe('filter and counts agree with the stored data (C10, C11; acceptance 9)', () => {
  it('per type and "no type", for a day and a period; cancelled bookings are not counted', async () => {
    const [drinks, lunch] = await types();
    const date = '2026-10-06';
    const a = await booked({ date, time: '18:00', reservationTypeId: drinks!.id });
    await booked({ date, time: '18:30', reservationTypeId: drinks!.id });
    await booked({ date, time: '19:00', reservationTypeId: lunch!.id });
    await booked({ date, time: '19:30' });
    const gone = await booked({ date, time: '20:00', reservationTypeId: lunch!.id });
    expect((await send('post', r.path(`/reservations/${gone.id}/cancel`), {})).status).toBe(200);

    const day = await list(`businessDate=${date}`);
    const byDrinks = await list(`businessDate=${date}&type=${drinks!.id}`);
    const byNone = await list(`businessDate=${date}&type=none`);
    expect(byDrinks.map((x) => x.id)).toContain(a.id);
    expect(byDrinks.every((x) => x.reservationTypeId === drinks!.id)).toBe(true);
    expect(byNone.every((x) => x.reservationTypeId === null)).toBe(true);

    const report = await counts(date, date);
    const live = day.filter((x) => x.bookingStatus !== 'cancelled');
    expect(report.total).toBe(live.length);
    for (const item of report.items) {
      const stored = live.filter((x) => x.reservationTypeId === item.reservationTypeId).length;
      expect(item.count, item.name ?? 'no type').toBe(stored);
    }
    expect(report.items.at(-1)).toMatchObject({ reservationTypeId: null, name: null, colour: null });
    expect(report.items.find((i) => i.reservationTypeId === lunch!.id)?.count).toBe(1);

    // A period: the bookings of earlier tests count as well; the window is at most 90 days.
    const period = await counts('2026-09-24', '2026-12-22');
    expect(period.total).toBeGreaterThanOrEqual(report.total);
    expect((await send('get', r.path('/reports/reservation-types?from=2026-09-24&to=2026-12-23'))).status).toBe(422);
  });
});

describe('the question in the booking widget (C1, C2, C6, C7, P2; acceptance 1, 2, 5, 6, 10)', () => {
  it('with the question off the page and the booking are as before: no key, and a type is refused', async () => {
    expect((await settings()).widgetAskReservationType).toBe(false);
    const guest = guestClient();
    const page = await guest.get(`/public/book/${SLUG}`);
    expect(page.status).toBe(200);
    expect(Object.keys(page.body)).not.toContain('reservationTypes');
    expect(Object.keys(page.body.widget)).not.toContain('askReservationType');
    const plain = await guest.post(`/public/book/${SLUG}/reservations`, publicBooking());
    expect(plain.status, JSON.stringify(plain.body)).toBe(201);
    const [drinks] = await types();
    const typed = await guest.post(
      `/public/book/${SLUG}/reservations`,
      publicBooking({ time: '19:30', reservationTypeId: drinks!.id }),
    );
    expect(typed.status).toBe(422);
    expect(err(typed).details).toEqual([{ field: 'reservationTypeId', code: 'unknown' }]);
  });

  it('cannot be switched on without an active type (P2)', async () => {
    const empty = await restaurant(app, 'types-c');
    const {
      locationId: _l,
      inherited,
      ...local
    } = LocationSettings.parse((await empty.admin.send('get', empty.path('/settings'))).body);
    const overrides = Object.fromEntries(Object.keys(inherited).map((key) => [key, null]));
    const res = await empty.admin.send(
      'put',
      empty.path('/settings'),
      { ...local, overrides, widgetAskReservationType: true },
      { headers: idempotency() },
    );
    expect(res.status).toBe(422);
    expect(err(res).details).toEqual([{ field: 'widgetAskReservationType', code: 'reservation_type_needed' }]);
  });

  it('with the question on the guest must choose one name; the colour never reaches the guest', async () => {
    expect((await putAsk(true)).status).toBe(200);
    const all = await types();
    const guest = guestClient();
    const location = PublicLocation.parse((await guest.get(`/public/book/${SLUG}`)).body);
    expect(location.reservationTypes).toEqual(
      // FEAT-020: with the weekdays the type is offered on (none set: every day).
      all.filter((t) => t.active).map(({ id, name, translations }) => ({ id, name, translations, weekdays: [] })),
    );
    const raw = JSON.stringify((await guest.get(`/public/book/${SLUG}`)).body);
    for (const t of all) expect(raw).not.toContain(t.colour);

    const missing = await guest.post(`/public/book/${SLUG}/reservations`, publicBooking({ time: '18:00' }));
    expect(missing.status).toBe(422);
    expect(err(missing).details).toEqual([{ field: 'reservationTypeId', code: 'required' }]);

    const chosen = all.find((t) => t.active)!;
    const ok = await guest.post(
      `/public/book/${SLUG}/reservations`,
      publicBooking({ time: '18:00', reservationTypeId: chosen.id, occasion: 'Jubileum' }),
    );
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    const created = PublicReservationResult.parse(ok.body).reservation;
    const stored = await reload(created.id);
    expect(stored.reservationTypeId).toBe(chosen.id);
    // The free-text occasion stays beside the type (decision B13).
    expect(stored.occasion).toBe('Jubileum');

    // The manage page names the type, never its colour (decision B13).
    const token = created.manageUrl.slice(created.manageUrl.lastIndexOf('/') + 1);
    const manage = await guest.get(`/manage/${token}`);
    expect(ManageView.parse(manage.body).reservation.reservationType).toBe(chosen.name);
    expect(JSON.stringify(manage.body)).not.toContain(chosen.colour);
  });

  it('a large-party request needs the type too', async () => {
    const [drinks] = (await types()).filter((t) => t.active);
    // Kamer seats 8: with an online maximum of 4, a party of 6 is a request (as in the B15 tests).
    await owner.query('UPDATE location_reservation_settings SET online_max_party = 4 WHERE location_id = $1', [
      r.scope.locationId,
    ]);
    const guest = guestClient();
    const missing = await guest.post(`/public/book/${SLUG}/reservations`, publicBooking({ partySize: 6 }));
    expect(missing.status).toBe(422);
    expect(err(missing).details).toEqual([{ field: 'reservationTypeId', code: 'required' }]);
    const ok = await guest.post(
      `/public/book/${SLUG}/reservations`,
      publicBooking({ partySize: 6, reservationTypeId: drinks!.id }),
    );
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(PublicReservationResult.parse(ok.body).reservation.bookingStatus).toBe('request');
    await owner.query('UPDATE location_reservation_settings SET online_max_party = NULL WHERE location_id = $1', [
      r.scope.locationId,
    ]);
  });

  it('changes show on the next load; a type switched off after the guest chose it is still accepted (§ 7; acceptance 10)', async () => {
    const guest = guestClient();
    const before = PublicLocation.parse((await guest.get(`/public/book/${SLUG}`)).body);
    const chosen = before.reservationTypes![0]!;
    const type = (await types()).find((t) => t.id === chosen.id)!;
    expect((await putType(type, { name: `${type.name} (nieuw)`, active: false })).status).toBe(200);
    const after = PublicLocation.parse((await guest.get(`/public/book/${SLUG}`)).body);
    expect(after.reservationTypes?.some((t) => t.id === chosen.id) ?? false).toBe(false);

    const late = await guest.post(
      `/public/book/${SLUG}/reservations`,
      publicBooking({ time: '20:30', reservationTypeId: chosen.id }),
    );
    expect(late.status, JSON.stringify(late.body)).toBe(201);
    expect((await reload(PublicReservationResult.parse(late.body).reservation.id)).reservationTypeId).toBe(chosen.id);

    // With every type switched off the page asks nothing and books without one.
    for (const t of (await types()).filter((x) => x.active)) {
      expect((await putType(t, { active: false })).status).toBe(200);
    }
    const none = await guest.get(`/public/book/${SLUG}`);
    expect(Object.keys(none.body)).not.toContain('reservationTypes');
    const plain = await guest.post(`/public/book/${SLUG}/reservations`, publicBooking({ time: '21:00' }));
    expect(plain.status, JSON.stringify(plain.body)).toBe(201);
  });
});
