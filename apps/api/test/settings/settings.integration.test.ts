import type { INestApplication } from '@nestjs/common';
import {
  LocationSettings,
  Offer,
  OfferList,
  OrganisationSettings,
  Phase,
  PhaseList,
  PublicLocation,
  Reservation,
  ReservationResult,
  TagDefinition,
  TagList,
} from '@guestit/contracts';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B22a — settings and configuration inheritance (HQ-003, SET-001,
// SET-003, SET-004, SET-006, SET-007; registers DR-72, DR-73): HQ defaults a
// location inherits until it sets its own value and gets back on revert
// (acceptance 1), one location's value never reaches another (acceptance 2),
// each setting changes behaviour (acceptance 3); offers checked by the
// server; phases as labels; attribute catalogues; the widget's required phone.
//
// The restaurant (capacity-setup.ts): dinner every day 17:00–22:00, a late
// service on Tuesday 21:30–01:00; Europe/Amsterdam. The clock stands on
// Thursday 24 September 2026 at 12:00 local time (10:00Z).

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
let second: { id: string; path: (suffix: string) => string };
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const GUEST = { actorType: 'guest' as const, actorId: null };
let ips = 0;

const org = (suffix: string) => `/orgs/${r.scope.organisationId}${suffix}`;
const send = (method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, payload?: object) =>
  method === 'get' ? r.admin.send('get', path) : r.admin.send(method, path, payload ?? {}, { headers: idempotency() });

async function hq(): Promise<OrganisationSettings> {
  return OrganisationSettings.parse((await send('get', org('/settings'))).body);
}

async function putHq(changes: Partial<OrganisationSettings>): Promise<OrganisationSettings> {
  const { organisationId: _o, ...current } = await hq();
  const res = await send('put', org('/settings'), { ...current, ...changes });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return OrganisationSettings.parse(res.body);
}

async function settings(path = r.path): Promise<LocationSettings> {
  const res = await send('get', path('/settings'));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return LocationSettings.parse(res.body);
}

/** The PUT body that keeps everything as it is: an override only where the location set one. */
function bodyOf(current: LocationSettings) {
  const { locationId: _l, inherited, ...local } = current;
  const overrides = Object.fromEntries(
    Object.entries(inherited).map(([key, v]) => [key, v.source === 'location' ? v.value : null]),
  );
  return { ...local, overrides };
}

async function putSettings(
  change: { overrides?: Record<string, unknown> } & Record<string, unknown>,
  path = r.path,
): Promise<LocationSettings> {
  const body = bodyOf(await settings(path));
  const { overrides, ...rest } = change;
  const res = await send('put', path('/settings'), {
    ...body,
    ...rest,
    overrides: { ...body.overrides, ...overrides },
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return LocationSettings.parse(res.body);
}

async function book(body: Record<string, unknown>): Promise<request.Response> {
  return send('post', r.path('/reservations'), {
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

const offerBody = (extra: Record<string, unknown> = {}) => ({
  name: 'Vroege vogel',
  description: 'Drie gangen voor 29,50',
  weekdays: [2, 3, 4],
  fromTime: '17:30',
  toTime: '18:30',
  minParty: 1,
  maxParty: 8,
  validFrom: null,
  validTo: null,
  active: true,
  online: true,
  ...extra,
});

function publicClient() {
  const ip = `198.51.100.${(ips += 1)}`;
  const server = () => request(app.getHttpServer());
  return {
    get: (path: string) => server().get(path).set('X-Forwarded-For', ip),
    post: (path: string, body: object) => server().post(path).set('X-Forwarded-For', ip).set(idempotency()).send(body),
  };
}

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  process.env.PUBLIC_BOOKING_BASE_URL = 'https://reserve.test.invalid/';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'settings-a');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  const created = await send('post', org('/locations'), {
    name: 'Restaurant settings-b',
    slug: 'second',
    publicSlug: 'pub-settings-b',
    timezone: 'Europe/Amsterdam',
    address: { line: null, postalCode: null, town: 'Town b', country: 'NL' },
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const id = created.body.id as string;
  second = { id, path: (suffix: string) => org(`/locations/${id}${suffix}`) };
}, 180_000);

afterAll(async () => {
  delete process.env.TRUST_PROXY;
  delete process.env.PUBLIC_BOOKING_BASE_URL;
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('inheritance (HQ-003; acceptance 1 and 2)', () => {
  it('without any settings, both locations show the built-in HQ defaults, from the organisation', async () => {
    expect(await hq()).toMatchObject({
      leadMinutes: 60,
      horizonDays: 90,
      onlineMaxParty: 10,
      cancelHours: 24,
      version: 0,
    });
    const first = await settings();
    expect(first.inherited.leadMinutes).toEqual({ value: 60, source: 'organisation', organisation: 60 });
    expect(first.inherited.widgetAccent).toEqual({ value: '#242222', source: 'organisation', organisation: '#242222' });
    expect(first.version).toBe(0);
  });

  it('an HQ change reaches every location that has no value of its own; an override wins; revert gives HQ back', async () => {
    await putHq({ leadMinutes: 120, widgetStyle: 'modern' });
    expect((await settings()).inherited.leadMinutes).toMatchObject({ value: 120, source: 'organisation' });
    expect((await settings(second.path)).inherited.leadMinutes).toMatchObject({ value: 120, source: 'organisation' });

    const own = await putSettings({ overrides: { leadMinutes: 30, widgetAccent: '#112233' } });
    expect(own.inherited.leadMinutes).toEqual({ value: 30, source: 'location', organisation: 120 });
    expect(own.inherited.widgetAccent).toMatchObject({ value: '#112233', source: 'location' });
    // The other location is untouched (acceptance 2).
    expect((await settings(second.path)).inherited.leadMinutes).toMatchObject({ value: 120, source: 'organisation' });
    expect((await settings(second.path)).inherited.widgetAccent).toMatchObject({
      value: '#242222',
      source: 'organisation',
    });

    // A later HQ change does not touch the override, but is what the location returns to.
    await putHq({ leadMinutes: 180 });
    expect((await settings()).inherited.leadMinutes).toEqual({ value: 30, source: 'location', organisation: 180 });
    const reverted = await putSettings({ overrides: { leadMinutes: null, widgetAccent: null } });
    expect(reverted.inherited.leadMinutes).toEqual({ value: 180, source: 'organisation', organisation: 180 });
    expect(reverted.inherited.widgetAccent).toMatchObject({ value: '#242222', source: 'organisation' });
    await putHq({ leadMinutes: 60, widgetStyle: 'classic' });
  });

  it('a stale version is 409 STALE_VERSION, for HQ and for the location', async () => {
    const current = await hq();
    const { organisationId: _o, ...body } = current;
    const res = await send('put', org('/settings'), { ...body, version: current.version + 5 });
    expect(res.status).toBe(409);
    expect(errorOf(res).code).toBe('STALE_VERSION');
    const local = bodyOf(await settings());
    const stale = await send('put', r.path('/settings'), { ...local, version: local.version + 5 });
    expect(stale.status).toBe(409);
    expect(errorOf(stale).code).toBe('STALE_VERSION');
  });

  it('every change is audited as settings.update with before and after', async () => {
    const { rows } = await owner.query<{ entity_type: string; location_id: string | null }>(
      `SELECT entity_type, location_id FROM audit_event WHERE organisation_id = $1 AND action = 'settings.update'`,
      [r.scope.organisationId],
    );
    expect(rows.some((row) => row.entity_type === 'organisation' && row.location_id === null)).toBe(true);
    expect(rows.some((row) => row.entity_type === 'location' && row.location_id === r.scope.locationId)).toBe(true);
  });

  it('a location manager may change the location, but not HQ', async () => {
    const user = await createStaff(app);
    await grant(
      app,
      user.id,
      { organisationId: r.scope.organisationId, locationId: r.scope.locationId },
      'location_manager',
    );
    const manager = await signIn(app, user.email);
    expect((await manager.send('get', r.path('/settings'))).status).toBe(200);
    expect([403, 404]).toContain((await manager.send('get', org('/settings'))).status);
    const current = await hq();
    const { organisationId: _o, ...body } = current;
    const res = await manager.send('put', org('/settings'), { ...body, leadMinutes: 5 }, { headers: idempotency() });
    expect([403, 404]).toContain(res.status);
    expect((await hq()).leadMinutes).toBe(current.leadMinutes);
    // Nor another location of the same organisation (acceptance 2).
    const other = bodyOf(await settings(second.path));
    expect((await manager.send('get', second.path('/settings'))).status).toBe(404);
    const crossed = await manager.send(
      'put',
      second.path('/settings'),
      { ...other, overrides: { ...other.overrides, leadMinutes: 5 } },
      { headers: idempotency() },
    );
    expect(crossed.status).toBe(404);
    expect((await settings(second.path)).inherited.leadMinutes.source).toBe('organisation');
  });
});

describe('each setting changes behaviour (acceptance 3)', () => {
  it('the inherited lead time decides online bookings; staff bookings ignore it', async () => {
    await putHq({ leadMinutes: 600 });
    // 19:00 today is seven hours away: within ten hours' notice.
    await expect(
      r.reservations.create(
        r.scope,
        {
          date: '2026-09-24',
          time: '19:00',
          partySize: 2,
          channel: 'online',
          source: 'widget',
          autoSeat: true,
          contact: { name: 'Laat', email: 'laat@example.nl' },
          note: null,
        },
        GUEST,
      ),
    ).rejects.toMatchObject({ details: [{ field: 'time', code: 'lead' }] });
    await booked({ date: '2026-09-24', time: '19:00' });
    await putHq({ leadMinutes: 60 });
  });

  it('a settings change never moves or changes an existing reservation', async () => {
    const before = await booked({ date: '2026-09-30', time: '19:00' });
    await putHq({ onlineMaxParty: 4, cancelHours: 48 });
    await putSettings({ overrides: { horizonDays: 10 }, walkinsEnabled: false });
    expect(await reload(before.id)).toEqual(before);
    await putHq({ onlineMaxParty: 10, cancelHours: 24 });
    await putSettings({ overrides: { horizonDays: null }, walkinsEnabled: true });
  });

  it('the public page shows the inherited values, the widget, the deposit and the online offers', async () => {
    await putSettings({ deposit: { fromParty: 8, perGuest: '15', currency: 'EUR' } });
    const res = await publicClient().get('/public/book/pub-settings-a');
    expect(res.status).toBe(200);
    const page = PublicLocation.parse(res.body);
    expect(page).toMatchObject({
      leadMinutes: 60,
      onlineMaxParty: 10,
      deposit: { fromParty: 8, perGuest: '15', currency: 'EUR' },
    });
    expect(page.widget).toMatchObject({ style: 'classic', accent: '#242222', askPhone: true, showOffers: true });
  });

  it('the widget asks for a phone: without one the online booking is 422; switched off, it books', async () => {
    const body = {
      date: '2026-10-01',
      time: '19:00',
      partySize: 2,
      language: 'nl',
      guest: { name: 'Zonder', email: 'zonder@example.nl' },
    };
    const refused = await publicClient().post('/public/book/pub-settings-a/reservations', body);
    expect(refused.status).toBe(422);
    expect(errorOf(refused).details).toEqual([{ field: 'guest.phone', code: 'required' }]);
    await putSettings({ widgetAskPhone: false });
    const ok = await publicClient().post('/public/book/pub-settings-a/reservations', body);
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    await putSettings({ widgetAskPhone: true });
  });

  it('ZC item 11: an asked occasion and note can be required online; every missing field is named in one 422', async () => {
    expect(await settings()).toMatchObject({ widgetRequireOccasion: false, widgetRequireNote: false });
    expect(await putSettings({ widgetRequireOccasion: true, widgetRequireNote: true })).toMatchObject({
      widgetRequireOccasion: true,
      widgetRequireNote: true,
    });
    const page = PublicLocation.parse((await publicClient().get('/public/book/pub-settings-a')).body);
    expect(page.widget).toMatchObject({ askOccasion: true, requireOccasion: true, askNote: true, requireNote: true });
    const path = '/public/book/pub-settings-a/reservations';
    const body = {
      date: '2026-10-02',
      time: '19:30',
      partySize: 2,
      language: 'nl',
      guest: { name: 'Verplicht', email: 'verplicht@example.nl' },
    };
    const refused = await publicClient().post(path, body);
    expect(refused.status).toBe(422);
    expect(errorOf(refused).details).toEqual([
      { field: 'guest.phone', code: 'required' },
      { field: 'occasion', code: 'required' },
      { field: 'note', code: 'required' },
    ]);
    // A field that is not asked is never required: without the note question only the occasion is needed.
    await putSettings({ widgetAskNote: false });
    const complete = { ...body, guest: { ...body.guest, phone: '+31 6 1234 5678' }, occasion: 'Verjaardag' };
    const ok = await publicClient().post(path, complete);
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    // Left out of an update: unchanged.
    const { widgetRequireOccasion: _o, widgetRequireNote: _n, ...rest } = bodyOf(await settings());
    const kept = await send('put', r.path('/settings'), { ...rest, widgetAskNote: true });
    expect(kept.status, JSON.stringify(kept.body)).toBe(200);
    expect(LocationSettings.parse(kept.body)).toMatchObject({ widgetRequireOccasion: true, widgetRequireNote: true });
    await putSettings({ widgetRequireOccasion: false, widgetRequireNote: false });
  });

  it('ZC item 11 (Codex): each restaurant enforces only its own required fields', async () => {
    // A second restaurant with its own organisation and capacity (pub-settings-c), so both can really book.
    const c = await restaurant(app, 'settings-c');
    const sendC = (method: 'get' | 'put', suffix: string, payload?: object) =>
      method === 'get'
        ? c.admin.send('get', c.path(suffix))
        : c.admin.send(method, c.path(suffix), payload ?? {}, { headers: idempotency() });
    const putC = async (change: Record<string, unknown>) => {
      const current = await sendC('get', '/settings');
      expect(current.status, JSON.stringify(current.body)).toBe(200);
      const res = await sendC('put', '/settings', { ...bodyOf(LocationSettings.parse(current.body)), ...change });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return LocationSettings.parse(res.body);
    };
    const reserve = (slug: string, time: string, email: string, extra: Record<string, unknown> = {}) =>
      publicClient().post(`/public/book/${slug}/reservations`, {
        date: '2026-10-03',
        time,
        partySize: 2,
        language: 'nl',
        guest: { name: 'Gast', email, phone: '+31 6 1234 5678' },
        ...extra,
      });

    // A requires the occasion and the note; C requires nothing.
    await putSettings({ widgetRequireOccasion: true, widgetRequireNote: true });
    expect(await putC({ widgetRequireOccasion: false, widgetRequireNote: false })).toMatchObject({
      widgetRequireOccasion: false,
      widgetRequireNote: false,
    });
    const pageA = PublicLocation.parse((await publicClient().get('/public/book/pub-settings-a')).body);
    const pageC = PublicLocation.parse((await publicClient().get('/public/book/pub-settings-c')).body);
    expect(pageA.widget).toMatchObject({ requireOccasion: true, requireNote: true });
    expect(pageC.widget).toMatchObject({ requireOccasion: false, requireNote: false });
    const refusedA = await reserve('pub-settings-a', '18:00', 'a1@example.nl');
    expect(refusedA.status).toBe(422);
    expect(errorOf(refusedA).details).toEqual([
      { field: 'occasion', code: 'required' },
      { field: 'note', code: 'required' },
    ]);
    const okC = await reserve('pub-settings-c', '18:00', 'c1@example.nl');
    expect(okC.status, JSON.stringify(okC.body)).toBe(201);

    // Flipped: C requires only the note; A requires nothing and books without either.
    await putSettings({ widgetRequireOccasion: false, widgetRequireNote: false });
    await putC({ widgetRequireNote: true });
    const refusedC = await reserve('pub-settings-c', '18:30', 'c2@example.nl');
    expect(refusedC.status).toBe(422);
    expect(errorOf(refusedC).details).toEqual([{ field: 'note', code: 'required' }]);
    const okA = await reserve('pub-settings-a', '18:30', 'a2@example.nl');
    expect(okA.status, JSON.stringify(okA.body)).toBe(201);
    const okC2 = await reserve('pub-settings-c', '18:30', 'c2@example.nl', { note: 'Bij het raam' });
    expect(okC2.status, JSON.stringify(okC2.body)).toBe(201);
    await putC({ widgetRequireNote: false });
  });
});

describe('the visible settings that had no behaviour test (block B26; SET-001..007)', () => {
  it('the location’s name and phone are what the booking page shows', async () => {
    const loc = await send('get', org(`/locations/${second.id}`));
    expect(loc.status, JSON.stringify(loc.body)).toBe(200);
    const {
      name: _n,
      phone: _p,
      id: _i,
      organisationId: _o,
      version,
      createdAt: _c,
      updatedAt: _u,
      ...rest
    } = loc.body as Record<string, unknown> & { version: number };
    const fields = Object.fromEntries(
      Object.entries(rest).filter(([key]) => ['slug', 'publicSlug', 'timezone', 'address', 'email'].includes(key)),
    );
    const saved = await send('put', org(`/locations/${second.id}`), {
      ...fields,
      name: 'De Nieuwe Naam',
      phone: '+31 30 123 4567',
      version,
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const page = PublicLocation.parse((await publicClient().get('/public/book/pub-settings-b')).body);
    expect(page).toMatchObject({ name: 'De Nieuwe Naam', phone: '+31 30 123 4567' });
  });

  it('show offers: off, the page lists none and an online booking with an offer is refused; on, it books', async () => {
    const offer = Offer.parse(
      (
        await send(
          'post',
          r.path('/offers'),
          offerBody({ name: 'Zichtbaar', weekdays: [], fromTime: null, toTime: null }),
        )
      ).body,
    );
    const body = {
      date: '2026-10-01',
      time: '19:00',
      partySize: 2,
      language: 'nl',
      offerId: offer.id,
      guest: { name: 'Aanbod', email: 'aanbod@example.nl', phone: '+31 6 1111 2222' },
    };
    await putSettings({ widgetShowOffers: false });
    const hidden = PublicLocation.parse((await publicClient().get('/public/book/pub-settings-a')).body);
    expect(hidden.widget.showOffers).toBe(false);
    expect(hidden.offers).toEqual([]);
    const refused = await publicClient().post('/public/book/pub-settings-a/reservations', body);
    expect(refused.status).toBe(422);
    expect(errorOf(refused).details).toEqual([{ field: 'offerId', code: 'unknown' }]);
    await putSettings({ widgetShowOffers: true });
    const shown = PublicLocation.parse((await publicClient().get('/public/book/pub-settings-a')).body);
    expect(shown.offers.map((o) => o.id)).toContain(offer.id);
    const ok = await publicClient().post('/public/book/pub-settings-a/reservations', body);
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    await send('delete', r.path(`/offers/${offer.id}`)).catch(() => undefined);
  });

  it('a paused offer and an offer outside its validity dates are refused, and leave the booking page', async () => {
    const make = async (extra: Record<string, unknown>) =>
      Offer.parse(
        (await send('post', r.path('/offers'), offerBody({ weekdays: [], fromTime: null, toTime: null, ...extra })))
          .body,
      );
    const paused = await make({ name: 'Gepauzeerd', active: false });
    const later = await make({ name: 'Vanaf december', validFrom: '2026-12-01', validTo: null });
    const ended = await make({ name: 'Tot 1 september', validFrom: null, validTo: '2026-09-01' });
    for (const [offer, code] of [
      [paused, 'inactive'],
      [later, 'dates'],
      [ended, 'dates'],
    ] as const) {
      const res = await book({ date: '2026-10-01', time: '19:00', offerId: offer.id });
      expect(res.status, offer.name).toBe(422);
      expect(errorOf(res).details, offer.name).toEqual([{ field: 'offerId', code }]);
    }
    // Inside its dates the same offer applies.
    expect((await booked({ date: '2026-12-03', time: '19:00', offerId: later.id })).offerId).toBe(later.id);
    const page = PublicLocation.parse((await publicClient().get('/public/book/pub-settings-a')).body);
    const listed = page.offers.map((o) => o.id);
    expect(listed).not.toContain(paused.id);
    expect(listed).not.toContain(ended.id);
  });
});

describe('offers (SET-004)', () => {
  let early: Offer;

  it('a location offer applies only on its days, window and party sizes', async () => {
    const res = await send('post', r.path('/offers'), offerBody());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    early = Offer.parse(res.body);
    expect(early).toMatchObject({ scope: 'location', enabledHere: true, usage: { upcoming: 0, total: 0 } });
    // Tuesday 29 September.
    const ok = await booked({ date: '2026-09-29', time: '18:00', offerId: early.id });
    expect(ok.offerId).toBe(early.id);
    // FEAT-024 P2: the booking carries the offer's name for the matrix.
    expect(ok.offerName).toBe(early.name);
    for (const [change, code] of [
      [{ time: '19:00' }, 'time'],
      [{ date: '2026-10-03' }, 'weekday'],
      [{ partySize: 9 }, 'party'],
    ] as const) {
      const bad = await book({ date: '2026-09-29', time: '18:00', offerId: early.id, ...change });
      expect(bad.status, JSON.stringify(bad.body)).toBe(422);
      expect(errorOf(bad).details).toEqual([{ field: 'offerId', code }]);
    }
  });

  it('moving a booking out of its offer’s window is refused; removing the offer is allowed', async () => {
    const current = await booked({ date: '2026-09-30', time: '18:00', offerId: early.id });
    const moved = await send('patch', r.path(`/reservations/${current.id}`), {
      version: current.version,
      patch: { time: '20:00' },
    });
    expect(moved.status).toBe(422);
    expect(errorOf(moved).details).toEqual([{ field: 'offerId', code: 'time' }]);
    const cleared = await send('patch', r.path(`/reservations/${current.id}`), {
      version: current.version,
      patch: { time: '20:00', offerId: null },
    });
    expect(cleared.status, JSON.stringify(cleared.body)).toBe(200);
    expect(ReservationResult.parse(cleared.body).reservation.offerId).toBeNull();
    expect(ReservationResult.parse(cleared.body).reservation.offerName).toBeNull();
  });

  it('the usage counts this month on the location’s calendar (FEAT-024 P9, the “Month” column)', async () => {
    // The clock stands on 24 September; one booking of `early` remains on 29 September, and one
    // in October counts as upcoming but not this month.
    await booked({ date: '2026-10-06', time: '18:00', offerId: early.id });
    const list = OfferList.parse((await send('get', r.path('/offers'))).body);
    expect(list.items.find((o) => o.id === early.id)!.usage).toEqual({ upcoming: 2, total: 2, month: 1 });
  });

  it('an offer not for online booking is refused online and allowed for staff', async () => {
    const res = await send(
      'post',
      r.path('/offers'),
      offerBody({ name: 'Alleen telefonisch', online: false, weekdays: [] }),
    );
    const counter = Offer.parse(res.body);
    await booked({ date: '2026-10-01', time: '18:00', offerId: counter.id });
    await expect(
      r.reservations.create(
        r.scope,
        {
          date: '2026-10-01',
          time: '18:00',
          partySize: 2,
          channel: 'online',
          source: 'widget',
          autoSeat: true,
          offerId: counter.id,
          contact: { name: 'Web', email: 'web-offer@example.nl' },
          note: null,
        },
        GUEST,
      ),
    ).rejects.toMatchObject({ details: [{ field: 'offerId', code: 'not-online' }] });
  });

  it('an HQ offer reaches every location; a location switches it off for itself only', async () => {
    const res = await send(
      'post',
      org('/offers'),
      offerBody({ name: 'Huisaanbod', weekdays: [], fromTime: null, toTime: null }),
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const house = Offer.parse(res.body);
    expect(house.scope).toBe('organisation');
    const here = OfferList.parse((await send('get', r.path('/offers'))).body).items.find((o) => o.id === house.id);
    expect(here).toMatchObject({ enabledHere: true });

    const off = await send('put', r.path(`/offers/${house.id}/state`), { enabled: false });
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    expect(Offer.parse(off.body).enabledHere).toBe(false);
    const refused = await book({ date: '2026-10-02', time: '19:00', offerId: house.id });
    expect(errorOf(refused).details).toEqual([{ field: 'offerId', code: 'unknown' }]);
    const elsewhere = OfferList.parse((await send('get', second.path('/offers'))).body).items.find(
      (o) => o.id === house.id,
    );
    expect(elsewhere).toMatchObject({ enabledHere: true });

    await send('put', r.path(`/offers/${house.id}/state`), { enabled: true });
    await booked({ date: '2026-10-02', time: '19:00', offerId: house.id });

    // A location cannot edit or delete an HQ offer, nor switch its own offers.
    expect(
      (await send('put', r.path(`/offers/${house.id}`), { ...offerBody(), archived: false, version: house.version }))
        .status,
    ).toBe(404);
    expect((await send('delete', r.path(`/offers/${house.id}`))).status).toBe(404);
    expect((await send('put', r.path(`/offers/${early.id}/state`), { enabled: false })).status).toBe(404);
  });

  it('a booked offer cannot be deleted (409 OFFER_IN_USE) but can be archived; an unused one is deleted', async () => {
    const del = await send('delete', r.path(`/offers/${early.id}`));
    expect(del.status).toBe(409);
    expect(errorOf(del).code).toBe('OFFER_IN_USE');
    const current = Offer.parse(
      OfferList.parse((await send('get', r.path('/offers'))).body).items.find((o) => o.id === early.id),
    );
    expect(current.usage.total).toBeGreaterThan(0);
    const archived = await send('put', r.path(`/offers/${early.id}`), {
      ...offerBody(),
      archived: true,
      version: current.version,
    });
    expect(archived.status, JSON.stringify(archived.body)).toBe(200);
    const after = await book({ date: '2026-09-29', time: '18:00', offerId: early.id });
    expect(errorOf(after).details).toEqual([{ field: 'offerId', code: 'inactive' }]);

    const spare = Offer.parse((await send('post', r.path('/offers'), offerBody({ name: 'Ongebruikt' }))).body);
    expect((await send('delete', r.path(`/offers/${spare.id}`))).status).toBe(204);
  });

  it('a stale offer version is 409; an inverted date range is 422', async () => {
    const spare = Offer.parse((await send('post', r.path('/offers'), offerBody({ name: 'Versie' }))).body);
    const stale = await send('put', r.path(`/offers/${spare.id}`), {
      ...offerBody(),
      archived: false,
      version: spare.version + 1,
    });
    expect(stale.status).toBe(409);
    const range = await send('post', r.path('/offers'), offerBody({ validFrom: '2026-12-31', validTo: '2026-12-01' }));
    expect(range.status).toBe(422);
  });
});

describe('the waitlist maximum (ZC item 7)', () => {
  it('saved and read back; left out keeps it; null clears it; out of range is 422; the other location keeps none', async () => {
    expect((await settings()).waitlistMaxParties ?? null).toBeNull();
    try {
      expect((await putSettings({ waitlistMaxParties: 20 })).waitlistMaxParties).toBe(20);
      expect((await settings()).waitlistMaxParties).toBe(20);
      // Left out of the update: unchanged.
      const { waitlistMaxParties: _w, ...withoutMax } = bodyOf(await settings());
      const kept = await send('put', r.path('/settings'), withoutMax);
      expect(kept.status, JSON.stringify(kept.body)).toBe(200);
      expect(LocationSettings.parse(kept.body).waitlistMaxParties).toBe(20);
      expect((await settings(second.path)).waitlistMaxParties ?? null).toBeNull();
      for (const bad of [0, 501, 2.5, '10']) {
        const res = await send('put', r.path('/settings'), { ...bodyOf(await settings()), waitlistMaxParties: bad });
        expect(res.status, `${String(bad)}: ${JSON.stringify(res.body)}`).toBe(422);
      }
      expect((await settings()).waitlistMaxParties).toBe(20);
      expect((await putSettings({ waitlistMaxParties: null })).waitlistMaxParties).toBeNull();
      expect((await settings()).waitlistMaxParties ?? null).toBeNull();
    } finally {
      await putSettings({ waitlistMaxParties: null });
    }
  });

  it('each location counts its own waitlist: full at one, the other still adds', async () => {
    const businessDate = '2026-10-05';
    const add = (path: (suffix: string) => string, name: string) =>
      send('post', path('/waitlist'), { name, partySize: 2, businessDate });
    await putSettings({ waitlistMaxParties: 1 });
    try {
      expect((await add(r.path, 'Eerste')).status).toBe(201);
      const full = await add(r.path, 'Tweede');
      expect(full.status, JSON.stringify(full.body)).toBe(409);
      expect(errorOf(full).code).toBe('WAITLIST_FULL');
      for (const name of ['Eerste', 'Tweede']) {
        const res = await add(second.path, name);
        expect(res.status, JSON.stringify(res.body)).toBe(201);
      }
    } finally {
      await putSettings({ waitlistMaxParties: null });
    }
  });
});

describe('phases (SET-006; labels only, DR-73 b)', () => {
  let phases: Phase[];

  it('every location has the fourteen default phases in order, a new one too', async () => {
    phases = PhaseList.parse((await send('get', r.path('/phases'))).body).items;
    expect(phases.map((p) => p.name)).toEqual([
      'Bevestigd',
      'Niet bevestigd',
      'Geen gehoor',
      'Verkeerd nummer',
      'Te laat',
      'VIP onderweg',
      'Wacht aan de bar',
      'Deels gezeten',
      'Voorgerecht',
      'Hoofdgerecht',
      'Dessert',
      'Rekening gevraagd',
      'Betaald',
      'Tafel afgeruimd',
    ]);
    expect(PhaseList.parse((await send('get', second.path('/phases'))).body).items).toHaveLength(14);
  });

  it('setting a phase changes the label only: the visit status, table and capacity stay', async () => {
    const res = await book({ date: '2026-10-05', time: '19:00', seat: { type: 'table', id: r.k1.id } });
    const current = ReservationResult.parse(res.body).reservation;
    const set = await send('post', r.path(`/reservations/${current.id}/phase`), {
      phaseId: phases[8]!.id,
      version: current.version,
    });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    const after = Reservation.parse(set.body);
    expect(after).toMatchObject({
      phaseId: phases[8]!.id,
      visitStatus: current.visitStatus,
      seatId: current.seatId,
      version: current.version + 1,
    });
    // A stale version, an unknown phase and an inactive phase are refused.
    const stale = await send('post', r.path(`/reservations/${current.id}/phase`), {
      phaseId: null,
      version: current.version,
    });
    expect(stale.status).toBe(409);
    const unknown = await send('post', r.path(`/reservations/${current.id}/phase`), {
      phaseId: '00000000-0000-4000-8000-000000000000',
      version: after.version,
    });
    expect(errorOf(unknown).details).toEqual([{ field: 'phaseId', code: 'unknown' }]);

    const used = await send('delete', r.path(`/phases/${phases[8]!.id}`));
    expect(used.status).toBe(409);
    expect(errorOf(used).code).toBe('PHASE_IN_USE');
    const off = phases[13]!;
    expect(
      (
        await send('put', r.path(`/phases/${off.id}`), {
          stage: off.stage,
          icon: off.icon,
          name: off.name,
          description: off.description,
          active: false,
          version: off.version,
        })
      ).status,
    ).toBe(200);
    const inactive = await send('post', r.path(`/reservations/${current.id}/phase`), {
      phaseId: off.id,
      version: after.version,
    });
    expect(errorOf(inactive).details).toEqual([{ field: 'phaseId', code: 'inactive' }]);
    const cleared = await send('post', r.path(`/reservations/${current.id}/phase`), {
      phaseId: null,
      version: after.version,
    });
    expect(Reservation.parse(cleared.body).phaseId).toBeNull();
  });

  it('names are unique per location (any case); a new phase goes last; reorder names every phase once', async () => {
    const taken = await send('post', r.path('/phases'), {
      stage: 'before',
      icon: 'star',
      name: 'vip ONDERWEG',
      description: null,
      active: true,
    });
    expect(taken.status).toBe(422);
    expect(errorOf(taken).details).toEqual([{ field: 'name', code: 'taken' }]);
    const created = Phase.parse(
      (
        await send('post', r.path('/phases'), {
          stage: 'before',
          icon: 'star',
          name: 'Jarig',
          description: null,
          active: true,
        })
      ).body,
    );
    expect(created.position).toBe(14);
    const all = PhaseList.parse((await send('get', r.path('/phases'))).body).items;
    expect((await send('put', r.path('/phases/order'), { ids: all.slice(1).map((p) => p.id) })).status).toBe(422);
    const reversed = all.map((p) => p.id).reverse();
    const res = await send('put', r.path('/phases/order'), { ids: reversed });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(PhaseList.parse(res.body).items.map((p) => p.id)).toEqual(reversed);
    expect((await send('delete', r.path(`/phases/${created.id}`))).status).toBe(204);
  });
});

describe('attribute catalogues (DR-73 interpretation 1)', () => {
  it('a rename rewrites the name on the reservations that carry it, in one go; deleting a used name is refused', async () => {
    const tag = TagDefinition.parse(
      (
        await send('post', r.path('/tags'), {
          kind: 'reservation',
          name: 'Verjaardag',
          colour: '#c2410c',
          description: null,
          active: true,
        })
      ).body,
    );
    expect(tag.colour).toBe('#C2410C');
    const carrying = await booked({ date: '2026-10-06', time: '19:00', tags: ['Verjaardag', 'Raam'] });
    const renamed = await send('put', r.path(`/tags/${tag.id}`), {
      name: 'Jarig',
      colour: tag.colour,
      description: null,
      active: true,
      version: tag.version,
    });
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
    expect(TagDefinition.parse(renamed.body)).toMatchObject({ name: 'Jarig', usage: 1 });
    const after = await reload(carrying.id);
    expect(after.tags).toEqual(['Jarig', 'Raam']);
    expect(after.version).toBe(carrying.version + 1);

    const del = await send('delete', r.path(`/tags/${tag.id}`));
    expect(del.status).toBe(409);
    expect(errorOf(del).code).toBe('TAG_IN_USE');
  });

  it('names are unique per kind (any case); guest and reservation catalogues are separate; an unused one deletes', async () => {
    const dupe = await send('post', r.path('/tags'), {
      kind: 'reservation',
      name: 'JARIG',
      colour: '#000000',
      description: null,
      active: true,
    });
    expect(dupe.status).toBe(422);
    const guestTag = await send('post', r.path('/tags'), {
      kind: 'guest',
      name: 'Jarig',
      colour: '#000000',
      description: null,
      active: true,
    });
    expect(guestTag.status, JSON.stringify(guestTag.body)).toBe(201);
    const guests = TagList.parse((await send('get', r.path('/tags?kind=guest'))).body).items;
    expect(guests.map((t) => t.name)).toEqual(['Jarig']);
    expect((await send('get', r.path('/tags'))).status).toBe(422);
    expect((await send('delete', r.path(`/tags/${guestTag.body.id}`))).status).toBe(204);
    // The other location has its own (empty) catalogue.
    expect(TagList.parse((await send('get', second.path('/tags?kind=reservation'))).body).items).toEqual([]);
  });
});
