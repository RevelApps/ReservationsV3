import type { INestApplication } from '@nestjs/common';
import { Location, ManageView, PublicLocation, PublicReservationResult, ReservationResult } from '@guestit/contracts';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { messagingEnv, setSms } from '../messaging/messaging-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp, TestCaptcha } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { eventually, FakeSmsTransport, startTestWorker } from '../support/test-worker';

// DR-191 — location settings a restaurant needs when it switches from another
// reservation system, against the real api, worker and database:
// (1) `hidePhoneInGuestMessages`: while it is on, no guest channel shows the
//     location's phone — the public booking page (which the gift card shop
//     reads too) and the guest's own reservation page answer `phone: null`;
//     guest e-mails and text messages never carry the number, on or off.
// (2) opening hours shown to guests: saved with the location, shown on the
//     booking and manage pages, never used to allow or refuse a booking.
//
// The restaurant (capacity-setup.ts): dinner every day 17:00–22:00 (online
// too); Europe/Amsterdam; public slug `pub-guest-info`. The clock stands on
// Sunday 20 September 2026, 12:00 in Amsterdam.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
let worker: Awaited<ReturnType<typeof startTestWorker>>;
let restoreEnv: () => void;
const sms = new FakeSmsTransport();
const clock = new FakeClock(new Date('2026-09-20T10:00:00.000Z'));
const SLUG = 'pub-guest-info';
/** The location's number: a value no other part of a message can contain by chance. */
const PHONE = '+31 20 555 0199';
const PHONE_DIGITS = ['555 0199', '5550199'];
let ips = 0;
let seq = 0;

const publicGet = (path: string) =>
  request(app.getHttpServer())
    .get(path)
    .set('X-Forwarded-For', `198.51.100.${(ips += 1)}`);

async function current(): Promise<Location> {
  const res = await r.admin.send('get', r.path(''));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return Location.parse(res.body);
}

/** Saves the location as the settings screen does: every editable field, the change, the version. */
async function save(change: Record<string, unknown>, leaveOut: string[] = []): Promise<Location> {
  const now = await current();
  const body: Record<string, unknown> = {
    name: now.name,
    slug: now.slug,
    publicSlug: now.publicSlug,
    timezone: now.timezone,
    address: now.address,
    phone: now.phone,
    email: now.email,
    defaultLanguage: now.defaultLanguage,
    hidePhoneInGuestMessages: now.hidePhoneInGuestMessages,
    version: now.version,
    ...change,
  };
  for (const key of leaveOut) delete body[key];
  const res = await r.admin.send('put', r.path(''), body, { headers: idempotency() });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return Location.parse(res.body);
}

async function publicLocation(): Promise<PublicLocation> {
  const res = await publicGet(`/public/book/${SLUG}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return PublicLocation.parse(res.body);
}

/** A guest books online; answers the booking with its manage token. */
async function bookOnline(email: string) {
  const res = await request(app.getHttpServer())
    .post(`/public/book/${SLUG}/reservations`)
    .set('X-Forwarded-For', `198.51.100.${(ips += 1)}`)
    .set(idempotency())
    .send({
      date: '2026-09-22',
      time: '19:00',
      partySize: 2,
      language: 'nl',
      guest: { name: 'Gast Online', email, phone: '+31 6 1234 5678' },
    });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const booked = PublicReservationResult.parse(res.body).reservation;
  return { ...booked, token: booked.manageUrl.slice(booked.manageUrl.lastIndexOf('/') + 1) };
}

/** Staff book a guest with an e-mail address and a mobile number (confirmation by e-mail and SMS). */
async function bookByStaff(email: string, mobile: string) {
  const res = await r.admin.send(
    'post',
    r.path('/reservations'),
    {
      date: '2026-09-23',
      time: '19:00',
      partySize: 2,
      channel: 'counter',
      seat: { type: 'zone', id: r.kamer.id },
      guest: { name: 'Gast Telefoon', email, phone: mobile },
      language: 'nl',
    },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return ReservationResult.parse(res.body).reservation;
}

const holdsPhone = (value: unknown) => PHONE_DIGITS.some((digits) => JSON.stringify(value).includes(digits));

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  process.env.PUBLIC_BOOKING_BASE_URL = 'https://reserve.test.invalid/';
  restoreEnv = messagingEnv();
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, captcha: new TestCaptcha() });
  r = await restaurant(app, 'guest-info');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  await setSms(owner, r.scope.locationId, true);
  worker = await startTestWorker(tdb.appUrl, { now: () => clock.now(), sms });
}, 180_000);

afterAll(async () => {
  delete process.env.TRUST_PROXY;
  delete process.env.PUBLIC_BOOKING_BASE_URL;
  await worker?.stop();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
  restoreEnv?.();
});

describe('DR-191 (1): hide the location phone from guests', () => {
  it('is off for a new location; switching it on keeps the number for staff and is audited', async () => {
    expect((await current()).hidePhoneInGuestMessages).toBe(false);
    await save({ phone: PHONE });
    const saved = await save({ hidePhoneInGuestMessages: true });
    expect(saved).toMatchObject({ phone: PHONE, hidePhoneInGuestMessages: true });
    const { rows } = await owner.query<{ before: string; after: string }>(
      `SELECT before_json->>'hidePhoneInGuestMessages' AS before, after_json->>'hidePhoneInGuestMessages' AS after
         FROM audit_event
        WHERE entity_id = $1 AND action = 'location.updated'
          AND before_json->>'hidePhoneInGuestMessages' IS DISTINCT FROM after_json->>'hidePhoneInGuestMessages'`,
      [r.scope.locationId],
    );
    expect(rows).toEqual([{ before: 'false', after: 'true' }]);
  });

  it('a save that leaves the field out (an older client) keeps it as it is', async () => {
    const saved = await save({ name: 'Restaurant guest-info' }, ['hidePhoneInGuestMessages']);
    expect(saved.hidePhoneInGuestMessages).toBe(true);
  });

  it('the booking page (and the gift card shop, which reads it) answers no phone while hidden, the number when shown', async () => {
    const hidden = await publicLocation();
    expect(hidden.phone).toBeNull();
    expect(holdsPhone(hidden)).toBe(false);
    await save({ hidePhoneInGuestMessages: false });
    expect((await publicLocation()).phone).toBe(PHONE);
    await save({ hidePhoneInGuestMessages: true });
    expect((await publicLocation()).phone).toBeNull();
  });

  it('the guest’s own reservation page answers no phone while hidden', async () => {
    const booked = await bookOnline(`online${(seq += 1)}@example.nl`);
    const res = await publicGet(`/manage/${booked.token}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const view = ManageView.parse(res.body);
    expect(view.location.phone).toBeNull();
    expect(holdsPhone(res.body)).toBe(false);
    await save({ hidePhoneInGuestMessages: false });
    expect(ManageView.parse((await publicGet(`/manage/${booked.token}`)).body).location.phone).toBe(PHONE);
    await save({ hidePhoneInGuestMessages: true });
  });

  it('e-mails and text messages to guests never carry the number, hidden or shown', async () => {
    for (const hide of [true, false]) {
      await save({ hidePhoneInGuestMessages: hide });
      const email = `mail${(seq += 1)}@example.nl`;
      const mobile = `+3161${String(2000000 + seq).padStart(7, '0')}`;
      const booked = await bookByStaff(email, mobile);
      // The confirmation goes first; a cancellation before it is sent would make it stale.
      await eventually(() => expect(worker.transport.to(email)).toHaveLength(1));
      const texts = await eventually(() => {
        const sent = sms.to(mobile);
        expect(sent.length).toBeGreaterThan(0);
        return sent;
      });
      const cancelled = await r.admin.send(
        'post',
        r.path(`/reservations/${booked.id}/cancel`),
        { version: booked.version },
        { headers: idempotency() },
      );
      expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
      const mails = await eventually(() => {
        const sent = worker.transport.to(email);
        expect(sent.map((m) => m.subject)).toHaveLength(2);
        return sent;
      });
      for (const message of [...mails, ...texts]) expect(holdsPhone(message), JSON.stringify(message)).toBe(false);
    }
    await save({ hidePhoneInGuestMessages: true });
  });
});

describe('DR-191 (2): opening hours, shown to guests only', () => {
  const block = (weekday: number, opens: string, closes: string) => ({
    weekday,
    opens,
    closes,
    closesNextDay: closes <= opens,
  });
  // Tuesday lunch only, Friday a lunch, a dinner and a late block past midnight (separate night events).
  const week = [
    block(5, '23:00', '03:00'),
    block(2, '12:00', '15:00'),
    block(5, '12:00', '15:00'),
    block(5, '18:00', '23:00'),
  ];
  const ordered = [week[1], week[2], week[3], week[0]];

  it('a new location has none; the week is saved at once, ordered, and audited with the location', async () => {
    expect((await current()).openingHours).toEqual([]);
    const saved = await save({ openingHours: week });
    expect(saved.openingHours).toEqual(ordered);
    const { rows } = await owner.query<{ after: unknown }>(
      `SELECT after_json->'openingHours' AS after FROM audit_event
        WHERE entity_id = $1 AND action = 'location.updated' AND jsonb_array_length(after_json->'openingHours') = 4`,
      [r.scope.locationId],
    );
    expect(rows).toEqual([{ after: ordered }]);
  });

  it('a save that leaves them out keeps them', async () => {
    expect((await save({ name: 'Restaurant guest-info' }, ['openingHours'])).openingHours).toEqual(ordered);
  });

  it('refuses overlaps (within a day and across midnight) and a wrong next-day flag, and changes nothing', async () => {
    const now = await current();
    const put = (openingHours: unknown) =>
      r.admin.send(
        'put',
        r.path(''),
        {
          name: now.name,
          slug: now.slug,
          publicSlug: now.publicSlug,
          timezone: now.timezone,
          address: now.address,
          openingHours,
          version: now.version,
        },
        { headers: idempotency() },
      );
    const sameDay = await put([block(1, '12:00', '16:00'), block(1, '15:00', '18:00')]);
    expect(sameDay.status).toBe(422);
    expect(sameDay.body.error.details).toEqual([{ field: 'openingHours.1', code: 'OPENING_HOURS_OVERLAP' }]);
    const pastMidnight = await put([block(5, '23:00', '03:00'), block(6, '02:00', '06:00')]);
    expect(pastMidnight.status).toBe(422);
    expect(pastMidnight.body.error.details).toEqual([{ field: 'openingHours.1', code: 'OPENING_HOURS_OVERLAP' }]);
    const flag = await put([{ weekday: 1, opens: '22:00', closes: '02:00', closesNextDay: false }]);
    expect(flag.status).toBe(422);
    expect(flag.body.error.details).toEqual([
      { field: 'openingHours.0.closesNextDay', code: 'OPENING_HOURS_NEXT_DAY' },
    ]);
    expect(await current()).toMatchObject({ version: now.version, openingHours: ordered });
  });

  it('the booking page and the guest’s reservation page show them', async () => {
    expect((await publicLocation()).openingHours).toEqual(ordered);
    const booked = await bookOnline(`hours${(seq += 1)}@example.nl`);
    const view = ManageView.parse((await publicGet(`/manage/${booked.token}`)).body);
    expect(view.location.openingHours).toEqual(ordered);
  });

  it('never allow or refuse a booking: Tuesday 19:00 is outside the opening hours but inside dinner, and books', async () => {
    // Opening hours on Tuesday 22 September: 12:00–15:00 only; the dinner service runs 17:00–22:00.
    const online = await bookOnline(`outside${(seq += 1)}@example.nl`);
    expect(online).toMatchObject({ date: '2026-09-22', time: '19:00', bookingStatus: 'confirmed' });
    const avail = await publicGet(`/public/book/${SLUG}/availability?date=2026-09-22&pax=2`);
    expect(avail.status).toBe(200);
    expect(JSON.stringify(avail.body)).toContain('19:00');
    // And inside the opening hours but outside every service nothing can be booked: 13:00 is not offered.
    expect(JSON.stringify(avail.body)).not.toContain('"13:00"');
    const staff = await r.admin.send(
      'post',
      r.path('/reservations'),
      {
        date: '2026-09-22',
        time: '20:00',
        partySize: 2,
        channel: 'counter',
        seat: { type: 'zone', id: r.kamer.id },
        guest: { name: 'Gast Laat' },
        language: 'nl',
      },
      { headers: idempotency() },
    );
    expect(staff.status, JSON.stringify(staff.body)).toBe(201);
  });

  it('another organisation sees none of them: not through the API, not through row-level security', async () => {
    const other = await restaurant(app, 'guest-info-b');
    const res = await other.admin.send('get', r.path(''));
    expect([403, 404]).toContain(res.status);
    const otherPage = PublicLocation.parse((await publicGet('/public/book/pub-guest-info-b')).body);
    expect(otherPage.openingHours).toEqual([]);
    // The application's own database role, in the other organisation's context, reads no row of this location.
    const asApp = new Client({ connectionString: tdb.appUrl });
    await asApp.connect();
    const count = async (organisationId: string) => {
      await asApp.query('BEGIN');
      await asApp.query("SELECT set_config('app.organisation_id', $1, true)", [organisationId]);
      await asApp.query("SELECT set_config('app.location_id', '', true)");
      const { rows } = await asApp.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM location_opening_hours WHERE location_id = $1',
        [r.scope.locationId],
      );
      await asApp.query('COMMIT');
      return rows[0]!.n;
    };
    try {
      expect(await count(r.scope.organisationId)).toBe(4);
      expect(await count(other.scope.organisationId)).toBe(0);
    } finally {
      await asApp.end();
    }
  });
});
