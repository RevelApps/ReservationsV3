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
