import type { INestApplication } from '@nestjs/common';
import {
  DayAvailability,
  ErrorEnvelope,
  LocationSettings,
  ManageView,
  MonthAvailability,
  PublicReservationResult,
  Reservation,
} from '@guestit/contracts';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp, TestCaptcha } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';

// FEAT-022 item 4 (register DR-147, DR-159): the guest changes date, time and
// party size from the manage link, through the one engine — checked like a new
// online booking (window, online party limit, capacity; the engine chooses the
// table), only while a free cancellation is possible, never for a request, a
// locked table or an agreed Booking Experience. The change is audited as the
// guest's, queues the change e-mail, and the links of earlier messages follow
// the new planned end.
//
// The restaurant (capacity-setup.ts): dinner 17:00–22:00 every day (online
// too); Kamer K1, K2 (4); Serre S1, S2 (2) and S1+S2 (4); Europe/Amsterdam.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
const slug = 'pub-change-a';
const clock = new FakeClock(new Date('2026-09-20T10:00:00.000Z')); // Sunday 20 September, 12:00 in Amsterdam
let ips = 0;
const freshIp = () => `198.51.100.${(ips += 1)}`;
const err = (res: request.Response) => ErrorEnvelope.parse(res.body).error;
const tokenOf = (url: string) => url.slice(url.lastIndexOf('/') + 1);

function client(ip = freshIp()) {
  const server = () => request(app.getHttpServer());
  return {
    get: (path: string) => server().get(path).set('X-Forwarded-For', ip),
    post: (path: string, body: object, headers: Record<string, string> = idempotency()) => {
      let req = server().post(path).set('X-Forwarded-For', ip);
      for (const [name, value] of Object.entries(headers)) req = req.set(name, value);
      return req.send(body);
    },
  };
}

async function book(fields: { date: string; time: string; partySize: number; email: string; phone?: string }) {
  const { email, phone = '+31 6 1234 5678', ...when } = fields;
  const res = await client().post(`/public/book/${slug}/reservations`, {
    ...when,
    language: 'nl',
    guest: { name: 'Wijzig Gast', email, phone },
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return PublicReservationResult.parse(res.body).reservation;
}

const view = async (token: string) => ManageView.parse((await client().get(`/manage/${token}`)).body);
const change = (token: string, body: object, headers?: Record<string, string>) =>
  client().post(`/manage/${token}/change`, body, headers);
const staffGet = async (id: string) =>
  Reservation.parse((await r.admin.send('get', r.path(`/reservations/${id}`))).body);
const changeMails = async (id: string) =>
  Number(
    (
      await owner.query<{ n: string }>(
        "SELECT count(*) AS n FROM notification WHERE reservation_id = $1 AND template = 'change'",
        [id],
      )
    ).rows[0]!.n,
  );

/** The location's settings as the API answers them. */
async function settingsOf(at: Restaurant = r): Promise<LocationSettings> {
  const res = await at.admin.send('get', at.path('/settings'));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return LocationSettings.parse(res.body);
}

/**
 * ZC item 3: the settings PUT with the full set as it stands; `changeHours` is
 * sent only when `changes` has it (left out = unchanged).
 */
async function putSettings(
  changes: { changeHours?: number | null; lateCancelOnline?: boolean },
  at: Restaurant = r,
): Promise<LocationSettings> {
  const res = await sendSettings(changes, at);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return LocationSettings.parse(res.body);
}

async function sendSettings(changes: { changeHours?: unknown }, at: Restaurant = r) {
  const { locationId: _l, inherited, changeHours: _c, ...local } = await settingsOf(at);
  const overrides = Object.fromEntries(
    Object.entries(inherited).map(([key, v]) => [key, v.source === 'location' ? v.value : null]),
  );
  return at.admin.send('put', at.path('/settings'), { ...local, overrides, ...changes }, { headers: idempotency() });
}

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  process.env.PUBLIC_BOOKING_BASE_URL = 'https://reserve.test.invalid/';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, captcha: new TestCaptcha() });
  r = await restaurant(app, 'change-a');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  // Online up to 6 guests, one hour ahead (the location's online rules).
  await owner.query(
    `INSERT INTO location_reservation_settings (organisation_id, location_id, online_max_party, lead_minutes)
     VALUES ($1, $2, 6, 60)
     ON CONFLICT (location_id) DO UPDATE SET online_max_party = 6, lead_minutes = 60,
       version = location_reservation_settings.version + 1`,
    [r.scope.organisationId, r.scope.locationId],
  );
}, 180_000);

afterAll(async () => {
  delete process.env.TRUST_PROXY;
  delete process.env.PUBLIC_BOOKING_BASE_URL;
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('the guest changes their own booking (FEAT-022 item 4)', () => {
  it('another day, time and party size: checked by the engine, a new table, audited, the change e-mail queued', async () => {
    const booked = await book({ date: '2026-09-22', time: '19:00', partySize: 2, email: 'wijzig@test.nl' });
    const token = tokenOf(booked.manageUrl);
    expect(await view(token)).toMatchObject({ canChange: true, canCancel: true, maxPartySize: 6 });
    const before = await staffGet(booked.id);

    // The times for the change, as on the booking page.
    const month = await client().get(`/manage/${token}/availability/month?month=2026-09&pax=4`);
    expect(month.status, JSON.stringify(month.body)).toBe(200);
    expect(MonthAvailability.parse(month.body).days.find((d) => d.date === '2026-09-24')?.status).toBe('bookable');
    const day = await client().get(`/manage/${token}/availability?date=2026-09-24&pax=4`);
    expect(day.status).toBe(200);
    expect(DayAvailability.parse(day.body).slots.map((s) => s.time)).toContain('20:00');

    const res = await change(token, { date: '2026-09-24', time: '20:00', partySize: 4 });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(ManageView.parse(res.body).reservation).toMatchObject({ date: '2026-09-24', time: '20:00', partySize: 4 });
    const after = await staffGet(booked.id);
    expect(after).toMatchObject({ date: '2026-09-24', time: '20:00', partySize: 4, bookingStatus: 'confirmed' });
    // A table for four, chosen by the engine (the old two-seat table does not fit).
    expect(after.seatId).not.toBeNull();
    expect(after.seatId).not.toBe(before.seatId);
    const { rows: audit } = await owner.query(
      "SELECT actor_type FROM audit_event WHERE entity_id = $1 AND action = 'reservation.update'",
      [booked.id],
    );
    expect(audit.map((a) => a.actor_type)).toEqual(['guest']);
    expect(await changeMails(booked.id)).toBe(1);

    // The same values again: nothing changes, nothing is sent.
    const again = await change(token, { date: '2026-09-24', time: '20:00', partySize: 4 });
    expect(again.status).toBe(200);
    expect((await staffGet(booked.id)).version).toBe(after.version);
    expect(await changeMails(booked.id)).toBe(1);
  });

  it('a double click is one change (Idempotency-Key); without a key it is refused', async () => {
    const booked = await book({ date: '2026-09-22', time: '18:00', partySize: 2, email: 'dubbel@test.nl' });
    const token = tokenOf(booked.manageUrl);
    expect((await change(token, { date: '2026-09-22', time: '18:30', partySize: 2 }, {})).status).toBe(400);
    const key = idempotency();
    const [one, two] = await Promise.all([
      change(token, { date: '2026-09-22', time: '18:30', partySize: 2 }, key),
      change(token, { date: '2026-09-22', time: '18:30', partySize: 2 }, key),
    ]);
    expect([one.status, two.status].filter((s) => s === 200).length).toBeGreaterThanOrEqual(1);
    expect([one.status, two.status].every((s) => s === 200 || s === 409)).toBe(true);
    expect(await changeMails(booked.id)).toBe(1);
  });

  it('the online rules apply: party limit, lead time, opening hours, capacity', async () => {
    const booked = await book({ date: '2026-09-22', time: '20:30', partySize: 2, email: 'regels@test.nl' });
    const token = tokenOf(booked.manageUrl);
    const big = await change(token, { date: '2026-09-22', time: '20:30', partySize: 7 });
    expect(big.status).toBe(422);
    const soon = await change(token, { date: '2026-09-20', time: '12:30', partySize: 2 });
    expect(soon.status).toBe(422);
    // Thursday has dinner only (17:00–22:00; Tuesday also has a late service).
    const closed = await change(token, { date: '2026-09-24', time: '23:30', partySize: 2 });
    expect([409, 422]).toContain(closed.status);
    // Every table taken at 21:00 on the 25th: the change is refused, the booking keeps its time.
    for (const email of ['vol1@test.nl', 'vol2@test.nl', 'vol3@test.nl']) {
      await book({ date: '2026-09-25', time: '21:00', partySize: 4, email });
    }
    const full = await change(token, { date: '2026-09-25', time: '21:00', partySize: 4 });
    expect([409, 422]).toContain(full.status);
    expect(await staffGet(booked.id)).toMatchObject({ date: '2026-09-22', time: '20:30', partySize: 2 });
    expect(await changeMails(booked.id)).toBe(0);
  });

  it('not for a request, a locked table or a cancelled booking (409 CHANGE_NOT_ALLOWED)', async () => {
    // A request: a party above the online maximum books without a table (RES-014).
    const asked = await client().post(`/public/book/${slug}/reservations`, {
      date: '2026-09-23',
      time: '19:00',
      partySize: 8,
      language: 'nl',
      guest: { name: 'Groep', email: 'groep@test.nl', phone: '+31 6 1234 5678' },
    });
    const requestToken = tokenOf(PublicReservationResult.parse(asked.body).reservation.manageUrl);
    expect((await view(requestToken)).canChange).toBe(false);
    const refused = await change(requestToken, { date: '2026-09-23', time: '19:30', partySize: 6 });
    expect(refused.status).toBe(409);
    expect(err(refused).code).toBe('CHANGE_NOT_ALLOWED');

    // A locked table is a staff decision.
    const locked = await book({ date: '2026-09-23', time: '20:00', partySize: 2, email: 'slot@test.nl' });
    const current = await staffGet(locked.id);
    const lock = await r.admin.send(
      'post',
      r.path(`/assignments/${current.assignment!.id}/lock`),
      { version: current.version },
      { headers: idempotency() },
    );
    expect(lock.status, JSON.stringify(lock.body)).toBe(200);
    const lockedToken = tokenOf(locked.manageUrl);
    expect((await view(lockedToken)).canChange).toBe(false);
    expect(err(await change(lockedToken, { date: '2026-09-23', time: '20:30', partySize: 2 })).code).toBe(
      'CHANGE_NOT_ALLOWED',
    );

    const gone = await book({ date: '2026-09-23', time: '21:00', partySize: 2, email: 'weg@test.nl' });
    const goneToken = tokenOf(gone.manageUrl);
    expect((await client().post(`/manage/${goneToken}/cancel`, {})).status).toBe(200);
    expect(err(await change(goneToken, { date: '2026-09-23', time: '21:30', partySize: 2 })).code).toBe(
      'CHANGE_NOT_ALLOWED',
    );
  });

  it('an unknown token is 404; after the cancellation window 409 CANCEL_WINDOW_CLOSED', async () => {
    expect((await change('AAAAAAAAAAAAAAAAAAAAAA', { date: '2026-09-27', time: '19:00', partySize: 2 })).status).toBe(
      404,
    );
    expect((await client().get('/manage/AAAAAAAAAAAAAAAAAAAAAA/availability?date=2026-09-27&pax=2')).status).toBe(404);
    const booked = await book({ date: '2026-09-27', time: '19:00', partySize: 2, email: 'laat@test.nl' });
    const token = tokenOf(booked.manageUrl);
    // 24 hours before 19:00 CEST is 17:00 UTC the day before; one minute later the window is closed.
    clock.advance(new Date('2026-09-26T17:01:00.000Z').getTime() - clock.now().getTime());
    expect(await view(token)).toMatchObject({ canChange: false, canCancel: false });
    const late = await change(token, { date: '2026-09-27', time: '20:00', partySize: 2 });
    expect(late.status).toBe(409);
    expect(err(late).code).toBe('CANCEL_WINDOW_CLOSED');
    expect(await staffGet(booked.id)).toMatchObject({ time: '19:00' });
  });
});

describe('the links of earlier messages follow the new planned end', () => {
  it('every manage token of the booking expires at the end of the changed visit', async () => {
    const booked = await book({ date: '2026-09-29', time: '18:00', partySize: 2, email: 'tokens@test.nl' });
    // A message link (as the sender stores one): expires at the old planned end.
    await owner.query(
      `INSERT INTO reservation_manage_token (token_hash, organisation_id, location_id, reservation_id, expires_at, created_at)
       VALUES (decode(md5('feat022'), 'hex') || decode(md5('feat022b'), 'hex'), $1, $2, $3, '2026-09-29T18:00:00Z', now())`,
      [r.scope.organisationId, r.scope.locationId, booked.id],
    );
    const res = await change(tokenOf(booked.manageUrl), { date: '2026-09-30', time: '21:00', partySize: 2 });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const view = ManageView.parse(res.body).reservation;
    const end = new Date(new Date(view.startAt).getTime() + view.durationMinutes * 60_000).toISOString();
    const { rows } = await owner.query('SELECT expires_at FROM reservation_manage_token WHERE reservation_id = $1', [
      booked.id,
    ]);
    expect(rows.map((row) => new Date(row.expires_at).toISOString())).toEqual([end]);
  });
});

describe('a booking under option (ZC item 2, Codex findings 1 and 4)', () => {
  it('the guest moves it earlier: the option follows the new arrival, and the guest never sees it', async () => {
    const booked = await book({ date: '2026-10-08', time: '19:00', partySize: 2, email: 'optie@test.nl' });
    const token = tokenOf(booked.manageUrl);
    const current = await staffGet(booked.id);
    const set = await r.admin.send(
      'post',
      r.path(`/reservations/${booked.id}/option`),
      { until: '2026-10-07T12:00:00.000Z', version: current.version },
      { headers: idempotency() },
    );
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    // The manage page and its change answer carry no option (raw body: the schema would strip it).
    const page = await client().get(`/manage/${token}`);
    expect(page.status).toBe(200);
    expect(JSON.stringify(page.body)).not.toMatch(/optionUntil|2026-10-07T12/);
    const res = await change(token, { date: '2026-10-06', time: '19:00', partySize: 2 });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(JSON.stringify(res.body)).not.toMatch(/optionUntil|2026-10-07T12/);
    const after = await staffGet(booked.id);
    expect(after).toMatchObject({ date: '2026-10-06', time: '19:00', optionUntil: '2026-10-06T17:00:00.000Z' });
  });
});

describe('a change window of its own (ZC item 3)', () => {
  it('changing online until 1 hour before while cancelling closes at 24; the settings answer shows it', async () => {
    const booked = await book({ date: '2026-10-01', time: '19:00', partySize: 2, email: 'wijzig-laat@test.nl' });
    const token = tokenOf(booked.manageUrl);
    // Through the settings API (PUT, then GET), as the settings screen does.
    expect((await putSettings({ changeHours: 1 })).changeHours).toBe(1);
    try {
      expect((await settingsOf()).changeHours).toBe(1);
      // 19:00 CEST = 17:00 UTC; 90 minutes before: past the cancellation window, inside the change window.
      clock.advance(new Date('2026-10-01T15:30:00.000Z').getTime() - clock.now().getTime());
      expect(await view(token)).toMatchObject({
        canCancel: false,
        canChange: true,
        changeUntil: '2026-10-01T16:00:00.000Z',
      });
      const moved = await change(token, { date: '2026-10-01', time: '20:00', partySize: 2 });
      expect(moved.status, JSON.stringify(moved.body)).toBe(200);
      expect(ManageView.parse(moved.body)).toMatchObject({ changeUntil: '2026-10-01T17:00:00.000Z' });
      // One minute past the new window: closed, with the code clients already know.
      clock.advance(new Date('2026-10-01T17:01:00.000Z').getTime() - clock.now().getTime());
      expect((await view(token)).canChange).toBe(false);
      const late = await change(token, { date: '2026-10-01', time: '20:30', partySize: 2 });
      expect(late.status).toBe(409);
      expect(err(late).code).toBe('CANCEL_WINDOW_CLOSED');
      expect(await staffGet(booked.id)).toMatchObject({ time: '20:00' });
    } finally {
      await putSettings({ changeHours: null });
    }
  });
});

describe('a late move does not reopen free cancellation (ZC item 3, Codex)', () => {
  it('cancelling closed at 24 hours, changing open until 1: after the move the expired deadline stays', async () => {
    const late = await book({ date: '2026-10-05', time: '19:00', partySize: 2, email: 'omweg@test.nl' });
    const early = await book({ date: '2026-10-10', time: '19:00', partySize: 2, email: 'vroeg@test.nl' });
    const token = tokenOf(late.manageUrl);
    await putSettings({ changeHours: 1 });
    try {
      // 19:00 CEST = 17:00 UTC; 90 minutes before: cancelling closed (24 h), changing still open (1 h).
      clock.advance(new Date('2026-10-05T15:30:00.000Z').getTime() - clock.now().getTime());
      expect(await view(token)).toMatchObject({
        canCancel: false,
        canChange: true,
        cancelUntil: '2026-10-04T17:00:00.000Z',
      });
      const moved = await change(token, { date: '2026-10-07', time: '19:00', partySize: 2 });
      expect(moved.status, JSON.stringify(moved.body)).toBe(200);
      // The change window counts from the new arrival; the free-cancellation deadline that passed stays.
      expect(ManageView.parse(moved.body)).toMatchObject({
        canChange: true,
        changeUntil: '2026-10-07T16:00:00.000Z',
        canCancel: false,
        cancelUntil: '2026-10-04T17:00:00.000Z',
      });
      const cancel = await client().post(`/manage/${token}/cancel`, {});
      expect(cancel.status, JSON.stringify(cancel.body)).toBe(409);
      expect(err(cancel).code).toBe('CANCEL_WINDOW_CLOSED');
      // A second move keeps it too.
      const again = await change(token, { date: '2026-10-09', time: '19:00', partySize: 2 });
      expect(again.status, JSON.stringify(again.body)).toBe(200);
      expect(ManageView.parse(again.body)).toMatchObject({ canCancel: false, cancelUntil: '2026-10-04T17:00:00.000Z' });
      expect(err(await client().post(`/manage/${token}/cancel`, {})).code).toBe('CANCEL_WINDOW_CLOSED');
      expect(await staffGet(late.id)).toMatchObject({ date: '2026-10-09', bookingStatus: 'confirmed' });

      // A move while free cancellation is still open: the deadline counts from the new arrival, as before.
      const earlyToken = tokenOf(early.manageUrl);
      const free = await change(earlyToken, { date: '2026-10-12', time: '19:00', partySize: 2 });
      expect(free.status, JSON.stringify(free.body)).toBe(200);
      expect(ManageView.parse(free.body)).toMatchObject({ canCancel: true, cancelUntil: '2026-10-11T17:00:00.000Z' });
    } finally {
      await putSettings({ changeHours: null });
    }
  });
});

describe('the change window through the settings API (ZC item 3, Codex)', () => {
  it('a PUT stores it, left out keeps it, null resets it; each restaurant has its own', async () => {
    const other = await restaurant(app, 'change-b');
    try {
      // The other restaurant has no settings row yet: a PUT without the field inserts one and leaves it unset.
      expect((await settingsOf(other)).changeHours).toBeNull();
      expect((await putSettings({}, other)).changeHours).toBeNull();
      expect((await settingsOf(other)).changeHours).toBeNull();

      expect((await putSettings({ changeHours: 2 })).changeHours).toBe(2);
      expect((await settingsOf()).changeHours).toBe(2);
      // Left out of a PUT (the row exists): unchanged.
      expect((await putSettings({})).changeHours).toBe(2);
      expect((await settingsOf()).changeHours).toBe(2);
      // The bounds of the contract (0–720) hold on the route.
      for (const bad of [-1, 721, 1.5, '2']) {
        const res = await sendSettings({ changeHours: bad });
        expect([400, 422], `changeHours ${bad}: ${res.status}`).toContain(res.status);
      }
      expect((await settingsOf()).changeHours).toBe(2);

      // The other restaurant sets its own; neither touches the other.
      expect((await putSettings({ changeHours: 5 }, other)).changeHours).toBe(5);
      expect((await settingsOf()).changeHours).toBe(2);
      expect((await settingsOf(other)).changeHours).toBe(5);

      // The manage views follow each restaurant's own window (19:00 CEST = 17:00 UTC).
      const here = await book({ date: '2026-10-20', time: '19:00', partySize: 2, email: 'hier@test.nl' });
      const there = await client().post('/public/book/pub-change-b/reservations', {
        date: '2026-10-20',
        time: '19:00',
        partySize: 2,
        language: 'nl',
        guest: { name: 'Wijzig Gast', email: 'daar@test.nl', phone: '+31 6 1234 5678' },
      });
      expect(there.status, JSON.stringify(there.body)).toBe(201);
      const hereToken = tokenOf(here.manageUrl);
      const thereToken = tokenOf(PublicReservationResult.parse(there.body).reservation.manageUrl);
      expect(await view(hereToken)).toMatchObject({
        changeUntil: '2026-10-20T15:00:00.000Z',
        cancelUntil: '2026-10-19T17:00:00.000Z',
      });
      expect(await view(thereToken)).toMatchObject({
        changeUntil: '2026-10-20T12:00:00.000Z',
        cancelUntil: '2026-10-19T17:00:00.000Z',
      });

      // null: the same as the cancellation window again.
      expect((await putSettings({ changeHours: null })).changeHours).toBeNull();
      expect((await settingsOf()).changeHours).toBeNull();
      const reset = await view(hereToken);
      expect(reset.changeUntil).toBe(reset.cancelUntil);
      expect((await view(thereToken)).changeUntil).toBe('2026-10-20T12:00:00.000Z');
    } finally {
      await putSettings({ changeHours: null });
      await putSettings({ changeHours: null }, other);
    }
  });

  it('a change at exactly changeUntil is accepted; a millisecond later it is 409 CANCEL_WINDOW_CLOSED', async () => {
    const booked = await book({ date: '2026-10-06', time: '19:00', partySize: 2, email: 'precies@test.nl' });
    const token = tokenOf(booked.manageUrl);
    await putSettings({ changeHours: 1 });
    try {
      // The next day, so the staff session of the settings calls stays valid on the test clock.
      // 19:00 CEST = 17:00 UTC; the window closes at 16:00 UTC, inclusive.
      clock.advance(new Date('2026-10-06T16:00:00.000Z').getTime() - clock.now().getTime());
      expect(await view(token)).toMatchObject({ canChange: true, changeUntil: '2026-10-06T16:00:00.000Z' });
      const onTime = await change(token, { date: '2026-10-06', time: '20:00', partySize: 2 });
      expect(onTime.status, JSON.stringify(onTime.body)).toBe(200);
      expect(ManageView.parse(onTime.body)).toMatchObject({ changeUntil: '2026-10-06T17:00:00.000Z' });
      clock.advance(new Date('2026-10-06T17:00:00.001Z').getTime() - clock.now().getTime());
      expect((await view(token)).canChange).toBe(false);
      const late = await change(token, { date: '2026-10-06', time: '20:30', partySize: 2 });
      expect(late.status).toBe(409);
      expect(err(late).code).toBe('CANCEL_WINDOW_CLOSED');
      expect(await staffGet(booked.id)).toMatchObject({ time: '20:00' });
    } finally {
      await putSettings({ changeHours: null });
    }
  });
});

describe('a staff move clears the kept cancellation deadline (ZC item 3)', () => {
  it('after a late guest move, a staff move is an agreement: free cancellation follows the normal rule again', async () => {
    const booked = await book({ date: '2026-10-08', time: '19:00', partySize: 2, email: 'akkoord@test.nl' });
    const token = tokenOf(booked.manageUrl);
    await putSettings({ changeHours: 1 });
    try {
      // 90 minutes before 19:00 CEST (17:00 UTC): cancelling closed, changing open; the guest moves it.
      clock.advance(new Date('2026-10-08T15:30:00.000Z').getTime() - clock.now().getTime());
      const moved = await change(token, { date: '2026-10-10', time: '19:00', partySize: 2 });
      expect(moved.status, JSON.stringify(moved.body)).toBe(200);
      expect(ManageView.parse(moved.body)).toMatchObject({ canCancel: false, cancelUntil: '2026-10-07T17:00:00.000Z' });

      // Staff move it by agreement with the guest.
      const current = await staffGet(booked.id);
      const staff = await r.admin.send(
        'patch',
        r.path(`/reservations/${booked.id}`),
        { version: current.version, patch: { date: '2026-10-13', time: '18:30' } },
        { headers: idempotency() },
      );
      expect(staff.status, JSON.stringify(staff.body)).toBe(200);
      expect(await view(token)).toMatchObject({ canCancel: true, cancelUntil: '2026-10-12T16:30:00.000Z' });
      const cancel = await client().post(`/manage/${token}/cancel`, {});
      expect(cancel.status, JSON.stringify(cancel.body)).toBe(200);
      expect(await staffGet(booked.id)).toMatchObject({ bookingStatus: 'cancelled' });
    } finally {
      await putSettings({ changeHours: null });
    }
  });
});

// ZC items 1 and 3 together: one eligibility rule (cancelEligibility) decides free, late or closed from the
// deadline kept at a late guest move, both on the manage page and under the lock at the cancellation.
describe('a late guest move with late cancellation (ZC items 1 and 3)', () => {
  /** The guest's late-cancellation counter at this location (0 when there is no row yet). */
  const lateCount = async (reservationId: string) => {
    const guestId = (await staffGet(reservationId)).guestId;
    expect(guestId).not.toBeNull();
    const res = await owner.query<{ n: number }>(
      'SELECT late_cancellations AS n FROM guest_location_data WHERE guest_id = $1 AND location_id = $2',
      [guestId, r.scope.locationId],
    );
    return res.rows[0]?.n ?? 0;
  };
  const cancel = (token: string, body: object = {}) => client().post(`/manage/${token}/cancel`, body);

  it('late cancellation on: after a move past the free deadline the cancellation is late, not free', async () => {
    const booked = await book({
      date: '2026-10-12',
      time: '20:00',
      partySize: 2,
      email: 'laat-verzet@test.nl',
      phone: '+31 6 3000 0001',
    });
    const token = tokenOf(booked.manageUrl);
    await putSettings({ changeHours: 1, lateCancelOnline: true });
    try {
      // 20:00 CEST = 18:00 UTC; 12 hours before: the free deadline (24 h) has passed, changing is open (1 h).
      // (Dates stay within a week, so the staff session does not expire while idle.)
      clock.advance(new Date('2026-10-12T06:00:00.000Z').getTime() - clock.now().getTime());
      expect(await view(token)).toMatchObject({ canChange: true, lateCancel: true });
      const moved = await change(token, { date: '2026-10-16', time: '20:00', partySize: 2 });
      expect(moved.status, JSON.stringify(moved.body)).toBe(200);
      // Counted from the new arrival the deadline would be 15 October, 18:00 UTC (free for days). It is kept.
      expect(ManageView.parse(moved.body)).toMatchObject({
        cancelUntil: '2026-10-11T18:00:00.000Z',
        canCancel: true,
        lateCancel: true,
        canChange: true,
      });
      const counted = await lateCount(booked.id);

      // Not confirmed as late: refused, nothing changes.
      const unconfirmed = await cancel(token);
      expect(unconfirmed.status, JSON.stringify(unconfirmed.body)).toBe(409);
      expect(err(unconfirmed).code).toBe('LATE_CANCEL_NOT_CONFIRMED');
      expect(await staffGet(booked.id)).toMatchObject({ bookingStatus: 'confirmed', cancelledLate: false });

      const confirmed = await cancel(token, { acceptLate: true });
      expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
      expect(await staffGet(booked.id)).toMatchObject({ bookingStatus: 'cancelled', cancelledLate: true });
      expect(await lateCount(booked.id)).toBe(counted + 1);
    } finally {
      await putSettings({ changeHours: null, lateCancelOnline: false });
    }
  });

  it('late cancellation off: the same cancellation is refused (409 CANCEL_WINDOW_CLOSED), even with acceptLate', async () => {
    const booked = await book({
      date: '2026-10-13',
      time: '20:00',
      partySize: 2,
      email: 'dicht-verzet@test.nl',
      phone: '+31 6 3000 0002',
    });
    const token = tokenOf(booked.manageUrl);
    await putSettings({ changeHours: 1, lateCancelOnline: false });
    try {
      clock.advance(new Date('2026-10-13T06:00:00.000Z').getTime() - clock.now().getTime());
      const moved = await change(token, { date: '2026-10-17', time: '20:00', partySize: 2 });
      expect(moved.status, JSON.stringify(moved.body)).toBe(200);
      expect(ManageView.parse(moved.body)).toMatchObject({
        cancelUntil: '2026-10-12T18:00:00.000Z',
        canCancel: false,
        lateCancel: false,
      });
      const counted = await lateCount(booked.id);
      for (const body of [{}, { acceptLate: true }]) {
        const res = await cancel(token, body);
        expect(res.status, JSON.stringify(res.body)).toBe(409);
        expect(err(res).code).toBe('CANCEL_WINDOW_CLOSED');
      }
      expect(await staffGet(booked.id)).toMatchObject({ bookingStatus: 'confirmed', cancelledLate: false });
      expect(await lateCount(booked.id)).toBe(counted);
    } finally {
      await putSettings({ changeHours: null });
    }
  });

  it('after a staff move the normal rule applies again: free, not late, the counter unchanged', async () => {
    const booked = await book({
      date: '2026-10-14',
      time: '20:00',
      partySize: 2,
      email: 'akkoord-laat@test.nl',
      phone: '+31 6 3000 0003',
    });
    const token = tokenOf(booked.manageUrl);
    await putSettings({ changeHours: 1, lateCancelOnline: true });
    try {
      clock.advance(new Date('2026-10-14T06:00:00.000Z').getTime() - clock.now().getTime());
      const moved = await change(token, { date: '2026-10-18', time: '20:00', partySize: 2 });
      expect(moved.status, JSON.stringify(moved.body)).toBe(200);
      expect(ManageView.parse(moved.body)).toMatchObject({ cancelUntil: '2026-10-13T18:00:00.000Z', lateCancel: true });

      // Staff move it by agreement with the guest; the kept deadline goes.
      const current = await staffGet(booked.id);
      const staff = await r.admin.send(
        'patch',
        r.path(`/reservations/${booked.id}`),
        { version: current.version, patch: { date: '2026-10-21', time: '18:30' } },
        { headers: idempotency() },
      );
      expect(staff.status, JSON.stringify(staff.body)).toBe(200);
      // 18:30 CEST = 16:30 UTC on 21 October; free cancellation until 24 hours before.
      expect(await view(token)).toMatchObject({
        cancelUntil: '2026-10-20T16:30:00.000Z',
        canCancel: true,
        lateCancel: false,
      });
      const counted = await lateCount(booked.id);
      const res = await cancel(token);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(await staffGet(booked.id)).toMatchObject({ bookingStatus: 'cancelled', cancelledLate: false });
      expect(await lateCount(booked.id)).toBe(counted);
    } finally {
      await putSettings({ changeHours: null, lateCancelOnline: false });
    }
  });

  it('a staff restore is a new agreement: the kept deadline goes, and the normal rule applies again', async () => {
    const booked = await book({
      date: '2026-10-15',
      time: '20:00',
      partySize: 2,
      email: 'hersteld-laat@test.nl',
      phone: '+31 6 3000 0004',
    });
    const token = tokenOf(booked.manageUrl);
    await putSettings({ changeHours: 1, lateCancelOnline: true });
    try {
      // 20:00 CEST = 18:00 UTC; 12 hours before, the guest moves it four days on: the passed deadline is kept.
      clock.advance(new Date('2026-10-15T06:00:00.000Z').getTime() - clock.now().getTime());
      const moved = await change(token, { date: '2026-10-19', time: '20:00', partySize: 2 });
      expect(moved.status, JSON.stringify(moved.body)).toBe(200);
      expect(ManageView.parse(moved.body)).toMatchObject({ cancelUntil: '2026-10-14T18:00:00.000Z', lateCancel: true });
      const lateCancel = await cancel(token, { acceptLate: true });
      expect(lateCancel.status, JSON.stringify(lateCancel.body)).toBe(200);
      expect(await staffGet(booked.id)).toMatchObject({ bookingStatus: 'cancelled', cancelledLate: true });

      // Staff restore the booking: a new agreement with the guest.
      await r.reservations.restore(r.scope, booked.id, { actorType: 'staff', actorId: r.adminId });
      expect(await staffGet(booked.id)).toMatchObject({ bookingStatus: 'confirmed', cancelledLate: false });
      const kept = await owner.query<{ guest_cancel_until: Date | null }>(
        'SELECT guest_cancel_until FROM reservation WHERE id = $1',
        [booked.id],
      );
      expect(kept.rows[0]!.guest_cancel_until).toBeNull();
      // 24 hours before 19 October, 18:00 UTC: free again.
      expect(await view(token)).toMatchObject({
        cancelUntil: '2026-10-18T18:00:00.000Z',
        canCancel: true,
        lateCancel: false,
      });
      const counted = await lateCount(booked.id);
      const res = await cancel(token);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(await staffGet(booked.id)).toMatchObject({ bookingStatus: 'cancelled', cancelledLate: false });
      expect(await lateCount(booked.id)).toBe(counted);
    } finally {
      await putSettings({ changeHours: null, lateCancelOnline: false });
    }
  });
});

// ZC item 3 (Codex, round 2): only a staff move of the arrival is a new agreement. A staff edit that keeps
// the arrival (party size, table, zone, or the same date and time sent again) keeps the deadline of a late
// guest move; a real move of the arrival clears it, through the edit and through the table swap alike.
describe('only a staff move of the arrival clears the kept deadline (ZC item 3, Codex)', () => {
  // The staff session of this file started on 20 September and lasts 30 days: these dates stay before 20 October.
  /** The stored guest_cancel_until of a booking, as an ISO string (null when none is kept). */
  const keptOf = async (id: string) => {
    const res = await owner.query<{ guest_cancel_until: Date | null }>(
      'SELECT guest_cancel_until FROM reservation WHERE id = $1',
      [id],
    );
    return res.rows[0]!.guest_cancel_until?.toISOString() ?? null;
  };
  const staffPatch = async (id: string, patch: object) => {
    const current = await staffGet(id);
    const res = await r.admin.send(
      'patch',
      r.path(`/reservations/${id}`),
      { version: current.version, patch },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  };
  const swap = async (id: string, otherId: string, when: { date?: string; time?: string } = {}) => {
    const [a, b] = [await staffGet(id), await staffGet(otherId)];
    const res = await r.admin.send(
      'post',
      r.path(`/reservations/${id}/swap`),
      { version: a.version, otherId, otherVersion: b.version, ...when },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  };

  it('the edit: party size, table and zone keep the deadline; a new arrival time clears it', async () => {
    const booked = await book({
      date: '2026-10-17',
      time: '19:00',
      partySize: 2,
      email: 'alleen-tafel@test.nl',
      phone: '+31 6 3000 0011',
    });
    const token = tokenOf(booked.manageUrl);
    await putSettings({ changeHours: 1 });
    try {
      // 90 minutes before 19:00 CEST (17:00 UTC): cancelling closed, changing open; the guest moves it.
      clock.advance(new Date('2026-10-17T15:30:00.000Z').getTime() - clock.now().getTime());
      const moved = await change(token, { date: '2026-10-20', time: '19:00', partySize: 2 });
      expect(moved.status, JSON.stringify(moved.body)).toBe(200);
      const kept = '2026-10-16T17:00:00.000Z';
      expect(await keptOf(booked.id)).toBe(kept);

      // Another zone, without a table.
      const seated = await staffGet(booked.id);
      const otherZone = seated.zoneId === r.kamer.id ? r.serre.id : r.kamer.id;
      await staffPatch(booked.id, { seat: { type: 'zone', id: otherZone } });
      expect(await staffGet(booked.id)).toMatchObject({ zoneId: otherZone, seatId: null });
      expect(await keptOf(booked.id)).toBe(kept);
      // Another table, with the same date and time sent again (as the editor does).
      await staffPatch(booked.id, { date: '2026-10-20', time: '19:00', seat: { type: 'table', id: r.k1.id } });
      expect(await staffGet(booked.id)).toMatchObject({ seatId: r.k1.id, time: '19:00' });
      expect(await keptOf(booked.id)).toBe(kept);
      // Another party size.
      await staffPatch(booked.id, { partySize: 3 });
      expect(await staffGet(booked.id)).toMatchObject({ partySize: 3 });
      expect(await keptOf(booked.id)).toBe(kept);
      expect(await view(token)).toMatchObject({ canCancel: false, cancelUntil: kept });

      // Staff move the arrival: a new agreement. 18:30 CEST on 20 October is 16:30 UTC.
      await staffPatch(booked.id, { time: '18:30' });
      expect(await keptOf(booked.id)).toBeNull();
      expect(await view(token)).toMatchObject({ canCancel: true, cancelUntil: '2026-10-19T16:30:00.000Z' });
    } finally {
      await putSettings({ changeHours: null });
    }
  });

  it('the swap: a table swap at the same time keeps the deadline; a swap to a new time clears it', async () => {
    const a = await book({
      date: '2026-10-19',
      time: '19:00',
      partySize: 2,
      email: 'wissel-a@test.nl',
      phone: '+31 6 3000 0012',
    });
    const b = await book({
      date: '2026-10-19',
      time: '19:00',
      partySize: 2,
      email: 'wissel-b@test.nl',
      phone: '+31 6 3000 0013',
    });
    const [tokenA, tokenB] = [tokenOf(a.manageUrl), tokenOf(b.manageUrl)];
    await putSettings({ changeHours: 1 });
    try {
      // 90 minutes before 19:00 CEST (17:00 UTC): both guests move to 21 October, past the free deadline.
      clock.advance(new Date('2026-10-19T15:30:00.000Z').getTime() - clock.now().getTime());
      for (const token of [tokenA, tokenB]) {
        const moved = await change(token, { date: '2026-10-21', time: '19:00', partySize: 2 });
        expect(moved.status, JSON.stringify(moved.body)).toBe(200);
      }
      const kept = '2026-10-18T17:00:00.000Z';
      expect(await keptOf(a.id)).toBe(kept);
      expect(await keptOf(b.id)).toBe(kept);
      const [seatA, seatB] = [(await staffGet(a.id)).seatId, (await staffGet(b.id)).seatId];
      expect(seatA).not.toBeNull();
      expect(seatB).not.toBeNull();

      // Swap the tables, with the same date and time sent again: no arrival moves, both deadlines stay.
      await swap(a.id, b.id, { date: '2026-10-21', time: '19:00' });
      expect(await staffGet(a.id)).toMatchObject({ seatId: seatB, time: '19:00' });
      expect(await keptOf(a.id)).toBe(kept);
      expect(await keptOf(b.id)).toBe(kept);

      // Swap back with a new time for A: A's arrival moves (a new agreement), B's does not.
      await swap(a.id, b.id, { date: '2026-10-21', time: '20:00' });
      expect(await staffGet(a.id)).toMatchObject({ seatId: seatA, time: '20:00' });
      expect(await staffGet(b.id)).toMatchObject({ seatId: seatB, time: '19:00' });
      expect(await keptOf(a.id)).toBeNull();
      expect(await keptOf(b.id)).toBe(kept);
      // 20:00 CEST on 21 October is 18:00 UTC.
      expect(await view(tokenA)).toMatchObject({ canCancel: true, cancelUntil: '2026-10-20T18:00:00.000Z' });
      expect(await view(tokenB)).toMatchObject({ canCancel: false, cancelUntil: kept });
    } finally {
      await putSettings({ changeHours: null });
    }
  });
});
