import type { INestApplication } from '@nestjs/common';
import {
  DayAvailability,
  ErrorEnvelope,
  IDEMPOTENT_REPLAYED_HEADER,
  ManageView,
  MonthAvailability,
  PublicHold,
  PublicLocation,
  PublicReservationResult,
  Reservation,
} from '@guestit/contracts';
import { sha256 } from '@guestit/backend';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp, TestCaptcha } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';

// Block B15: the public booking API and guest self-service against a real
// database, without a session — slug scope, the online rules, the server's
// table choice, holds (acceptance 5), duplicate protection, idempotent replay
// with a new manage link, and the manage link with the cancellation window
// (acceptance 4). `e2e_annuleren` (prototype/tests/e2e_annuleren.py) is
// translated in the last block: a guest cancels: well before the deadline,
// exactly on it, one minute inside it, already cancelled, unknown and altered
// codes, a no-show, a double click, and the table's capacity before and after.
//
// The restaurant (capacity-setup.ts): dinner 17:00–22:00 every day (online
// too); Kamer K1, K2 (4); Serre S1, S2 (2) and S1+S2 (4); Europe/Amsterdam.
// Each test books from its own IP (X-Forwarded-For behind TRUST_PROXY), so the
// abuse limits of one test never reach another.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
let slug: string;
const clock = new FakeClock(new Date('2026-09-20T10:00:00.000Z')); // Sunday 20 September, 12:00 in Amsterdam
let ips = 0;
const freshIp = () => `198.51.100.${(ips += 1)}`;

// The widget asks for a phone by default (block B22a; SET-003): every booking here gives one.
const guest = (name: string, email: string, phone = '+31 6 1234 5678') => ({ name, email, phone });

function publicClient(ip = freshIp()) {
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

const book = (path: string) => `/public/book/${slug}${path}`;
const tokenOf = (url: string) => url.slice(url.lastIndexOf('/') + 1);
const err = (res: request.Response) => ErrorEnvelope.parse(res.body).error;

async function reserve(
  client: ReturnType<typeof publicClient>,
  fields: {
    date: string;
    time: string;
    partySize: number;
    email: string;
    holdId?: string;
    name?: string;
    phone?: string;
  },
  headers?: Record<string, string>,
) {
  return client.post(
    book('/reservations'),
    {
      date: fields.date,
      time: fields.time,
      partySize: fields.partySize,
      language: 'nl',
      guest: guest(fields.name ?? 'Gast', fields.email, fields.phone),
      ...(fields.holdId ? { holdId: fields.holdId } : {}),
    },
    headers,
  );
}

/** Sets the location's online rules directly (their route arrives in block B22). */
async function settings(fields: { online_max_party?: number; lead_minutes?: number }): Promise<void> {
  await owner.query(
    `INSERT INTO location_reservation_settings (organisation_id, location_id, online_max_party, lead_minutes)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (location_id) DO UPDATE SET online_max_party = EXCLUDED.online_max_party,
       lead_minutes = EXCLUDED.lead_minutes, version = location_reservation_settings.version + 1`,
    [r.scope.organisationId, r.scope.locationId, fields.online_max_party ?? 10, fields.lead_minutes ?? 60],
  );
}

/** ZC item 1: switches late cancellation online on or off through the settings route. */
async function allowLate(lateCancelOnline: boolean): Promise<void> {
  const current = (await r.admin.send('get', r.path('/settings'))).body as {
    locationId: string;
    inherited: Record<string, { source: string; value: unknown }>;
  } & Record<string, unknown>;
  const { locationId: _l, inherited, ...local } = current;
  const overrides = Object.fromEntries(
    Object.entries(inherited).map(([key, v]) => [key, v.source === 'location' ? v.value : null]),
  );
  const res = await r.admin.send(
    'put',
    r.path('/settings'),
    { ...local, overrides, lateCancelOnline },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  expect((res.body as { lateCancelOnline: boolean }).lateCancelOnline).toBe(lateCancelOnline);
}

async function staffGet(id: string): Promise<Reservation> {
  return Reservation.parse((await r.admin.send('get', r.path(`/reservations/${id}`))).body);
}

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  process.env.PUBLIC_BOOKING_BASE_URL = 'https://reserve.test.invalid/';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, captcha: new TestCaptcha() });
  r = await restaurant(app, 'public-a');
  slug = 'pub-public-a';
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

describe('the public address', () => {
  it('answers the booking facts without a session', async () => {
    const res = await publicClient().get(book(''));
    expect(res.status).toBe(200);
    expect(PublicLocation.parse(res.body)).toMatchObject({
      name: 'Restaurant public-a',
      timeZone: 'Europe/Amsterdam',
      today: '2026-09-20',
      onlineMaxParty: 10,
      leadMinutes: 60,
      horizonDays: 90,
      cancelHours: 24,
      languages: ['nl', 'en', 'de', 'fr'],
      defaultLanguage: 'nl',
      // Block B37 (register DR-77): open until block B28; no captcha provider is configured here.
      publicBooking: 'open',
      captcha: { provider: 'unconfigured' },
    });
  });

  it('an unknown or malformed slug is 404', async () => {
    for (const path of ['/public/book/no-such-place', '/public/book/BAD_slug', '/public/book/ab']) {
      expect((await publicClient().get(path)).status, path).toBe(404);
    }
  });

  it('indicative availability for the online channel', async () => {
    const day = await publicClient().get(book('/availability?date=2026-09-24&pax=2'));
    expect(day.status).toBe(200);
    const parsed = DayAvailability.parse(day.body);
    expect(parsed).toMatchObject({ channel: 'online', status: 'bookable', indicative: true });
    expect(parsed.slots.length).toBeGreaterThan(0);
    const month = await publicClient().get(book('/availability/month?month=2026-09&pax=2'));
    expect(MonthAvailability.parse(month.body).days.length).toBe(30);
    expect((await publicClient().get(book('/availability?date=2026-09-24&pax=2&channel=counter'))).status).toBe(422);
  });
});

describe('holds and bookings', () => {
  it('the server chooses the smallest table that fits, a single table before a combination', async () => {
    const client = publicClient();
    const two = await client.post(book('/holds'), { date: '2026-09-24', time: '18:00', partySize: 2 });
    expect(two.status, JSON.stringify(two.body)).toBe(201);
    const three = await client.post(book('/holds'), { date: '2026-09-24', time: '18:00', partySize: 3 });
    expect(three.status).toBe(201);
    const seats = await owner.query<{ id: string; table_id: string | null; combination_id: string | null }>(
      'SELECT id, table_id, combination_id FROM capacity_hold WHERE id = ANY($1)',
      [[PublicHold.parse(two.body).id, PublicHold.parse(three.body).id]],
    );
    const seatOf = (id: string) => seats.rows.find((row) => row.id === id)!;
    expect(seatOf(two.body.id).table_id).toBe(r.s1.id);
    expect(seatOf(three.body.id).table_id).toBe(r.k1.id);
  });

  it('books from a hold: the hold is consumed, the manage link answered once and stored only as a hash', async () => {
    const client = publicClient();
    const hold = PublicHold.parse(
      (await client.post(book('/holds'), { date: '2026-09-24', time: '19:00', partySize: 2 })).body,
    );
    expect(hold).toMatchObject({ date: '2026-09-24', time: '19:00', partySize: 2 });
    const res = await reserve(client, { ...hold, email: 'hold@example.nl', holdId: hold.id });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const booked = PublicReservationResult.parse(res.body).reservation;
    expect(booked).toMatchObject({ date: '2026-09-24', time: '19:00', partySize: 2, bookingStatus: 'confirmed' });
    expect(booked.manageUrl).toMatch(/^https:\/\/reserve\.test\.invalid\/manage\/[A-Za-z0-9_-]{22}$/);
    const held = await owner.query<{ table_id: string }>('SELECT table_id FROM capacity_hold WHERE id = $1', [hold.id]);
    const staffView = await staffGet(booked.id);
    // S1 is still held by the previous test's 18:00 hold: the server chose S2, and the booking keeps the hold's table.
    expect(held.rows[0]!.table_id).toBe(r.s2.id);
    expect(staffView).toMatchObject({ channel: 'online', source: 'widget', seatId: r.s2.id });
    expect(staffView.guestId).not.toBeNull();
    const row = await owner.query<{ manage_token_hash: Buffer; manage_token_expires_at: Date; consumed: Date }>(
      `SELECT r.manage_token_hash, r.manage_token_expires_at, h.consumed_at AS consumed
       FROM reservation r JOIN capacity_hold h ON h.consumed_by_reservation_id = r.id WHERE r.id = $1`,
      [booked.id],
    );
    expect(row.rows[0]!.manage_token_hash.equals(sha256(tokenOf(booked.manageUrl)))).toBe(true);
    expect(new Date(row.rows[0]!.manage_token_expires_at).toISOString()).toBe(
      new Date(new Date(booked.startAt).getTime() + booked.durationMinutes * 60_000).toISOString(),
    );
    const stored = await owner.query<{ body: string }>('SELECT response_body::text AS body FROM idempotency_record');
    expect(stored.rows.some((x) => x.body?.includes(tokenOf(booked.manageUrl)))).toBe(false);
  });

  it('a hold of another time or party is refused', async () => {
    const client = publicClient();
    const hold = PublicHold.parse(
      (await client.post(book('/holds'), { date: '2026-09-24', time: '20:00', partySize: 2 })).body,
    );
    const res = await reserve(client, { ...hold, time: '20:15', email: 'mismatch@example.nl', holdId: hold.id });
    expect(res.status).toBe(422);
    expect(err(res).details).toEqual([{ field: 'holdId', code: 'hold-mismatch' }]);
  });

  it('books without a hold: the table is chosen under the capacity lock', async () => {
    const res = await reserve(publicClient(), {
      date: '2026-09-25',
      time: '19:00',
      partySize: 4,
      email: 'nohold@example.nl',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const booked = PublicReservationResult.parse(res.body).reservation;
    expect((await staffGet(booked.id)).seatId).toBe(r.k1.id);
  });

  it('a party above the online maximum becomes a request without a table (RES-014); it cannot hold', async () => {
    // Kamer seats 8: with an online maximum of 4, a party of 6 is a request that fits a zone.
    await settings({ online_max_party: 4 });
    try {
      const client = publicClient();
      const held = await client.post(book('/holds'), { date: '2026-09-27', time: '21:00', partySize: 6 });
      expect(held.status).toBe(422);
      expect(err(held).details).toEqual([{ field: 'partySize', code: 'request-only' }]);
      const res = await reserve(client, { date: '2026-09-27', time: '21:00', partySize: 6, email: 'group@example.nl' });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      const booked = PublicReservationResult.parse(res.body).reservation;
      expect(booked.bookingStatus).toBe('request');
      const staffView = await staffGet(booked.id);
      expect(staffView).toMatchObject({ seatId: null, zoneId: r.kamer.id });
      // Larger than any zone: refused, nothing written.
      const tooLarge = await reserve(client, {
        date: '2026-09-27',
        time: '18:00',
        partySize: 12,
        email: 'big@example.nl',
      });
      expect(tooLarge.status).toBe(409);
      expect(err(tooLarge).details).toContainEqual({ field: 'zoneId', code: 'zone-cap' });
    } finally {
      await settings({});
    }
  });

  it('the online rules apply: lead time and horizon', async () => {
    const client = publicClient();
    // Now is 12:00; with ten hours' notice required, today's 17:00 is too soon.
    await settings({ lead_minutes: 600 });
    try {
      const lead = await reserve(client, { date: '2026-09-20', time: '17:00', partySize: 2, email: 'late@example.nl' });
      expect(lead.status).toBe(422);
      expect(err(lead).details).toEqual([{ field: 'time', code: 'lead' }]);
    } finally {
      await settings({});
    }
    const far = await reserve(client, { date: '2027-01-20', time: '19:00', partySize: 2, email: 'far@example.nl' });
    expect(far.status).toBe(422);
    expect(err(far).details).toEqual([{ field: 'date', code: 'horizon' }]);
  });

  it('duplicate protection: the same email at the same arrival is 409 DUPLICATE_RESERVATION', async () => {
    const client = publicClient();
    const fields = { date: '2026-09-26', time: '19:00', partySize: 2, email: 'dup@example.nl' };
    expect((await reserve(client, fields)).status).toBe(201);
    const again = await reserve(client, { ...fields, email: 'DUP@example.nl' });
    expect(again.status).toBe(409);
    expect(err(again).code).toBe('DUPLICATE_RESERVATION');
  });

  it('a replay (same Idempotency-Key) answers the same booking with a new manage link that replaces the old one', async () => {
    const client = publicClient();
    const headers = idempotency();
    const fields = { date: '2026-09-26', time: '20:00', partySize: 2, email: 'replay@example.nl' };
    const first = await reserve(client, fields, headers);
    expect(first.status).toBe(201);
    const again = await reserve(client, fields, headers);
    expect(again.status).toBe(201);
    expect(again.headers[IDEMPOTENT_REPLAYED_HEADER.toLowerCase()]).toBe('true');
    const a = PublicReservationResult.parse(first.body).reservation;
    const b = PublicReservationResult.parse(again.body).reservation;
    expect({ ...b, manageUrl: '' }).toEqual({ ...a, manageUrl: '' });
    expect(b.manageUrl).not.toBe(a.manageUrl);
    expect((await publicClient().get(`/manage/${tokenOf(a.manageUrl)}`)).status).toBe(404);
    expect((await publicClient().get(`/manage/${tokenOf(b.manageUrl)}`)).status).toBe(200);
    const mismatch = await reserve(client, { ...fields, time: '20:15' }, headers);
    expect(mismatch.status).toBe(409);
    expect(err(mismatch).code).toBe('IDEMPOTENCY_MISMATCH');
  });
});

describe('guest self-service — translation of e2e_annuleren (RES-013)', () => {
  const cancel = (token: string, client = publicClient(), body: object = {}) =>
    client.post(`/manage/${token}/cancel`, body);
  const view = async (token: string) => ManageView.parse((await publicClient().get(`/manage/${token}`)).body);
  const guestCancels = async (id: string) =>
    Number(
      (
        await owner.query<{ n: string }>(
          "SELECT count(*) AS n FROM audit_event WHERE entity_id = $1 AND action = 'reservation.cancel' AND actor_type = 'guest'",
          [id],
        )
      ).rows[0]!.n,
    );

  it('well before the deadline: the guest sees and cancels; a double click is one cancellation; the table is free at once', async () => {
    const booked = PublicReservationResult.parse(
      (
        await reserve(publicClient(), {
          date: '2026-09-22',
          time: '19:00',
          partySize: 2,
          email: 'ruim@test.nl',
          name: 'Annuleer Ruim',
        })
      ).body,
    ).reservation;
    const token = tokenOf(booked.manageUrl);
    expect(token).toMatch(/^[A-Za-z0-9_-]{22}$/); // 128 bits, not guessable
    const before = await view(token);
    // Block B37: the zone of the location, to show cancelUntil on its wall clock.
    expect(before.location.timeZone).toBe('Europe/Amsterdam');
    expect(before).toMatchObject({ canCancel: true, reservation: { guestName: 'Annuleer Ruim' } });
    const seat = (await staffGet(booked.id)).seatId!;
    const blocked = await r.admin.send(
      'post',
      r.path('/reservations'),
      { date: '2026-09-22', time: '19:00', partySize: 2, channel: 'counter', seat: { type: 'table', id: seat } },
      { headers: idempotency() },
    );
    expect(blocked.status).toBe(409); // before: the table is taken
    const client = publicClient();
    const [one, two] = await Promise.all([cancel(token, client), cancel(token, client)]);
    expect([one.status, two.status].sort()).toEqual([200, 200].sort());
    expect(ManageView.parse(one.body).reservation.bookingStatus).toBe('cancelled');
    expect(await guestCancels(booked.id)).toBe(1);
    const free = await r.admin.send(
      'post',
      r.path('/reservations'),
      { date: '2026-09-22', time: '19:00', partySize: 2, channel: 'counter', seat: { type: 'table', id: seat } },
      { headers: idempotency() },
    );
    expect(free.status).toBe(201); // after: the table is free at once

    // Already cancelled: the same link says so; there is nothing left to cancel.
    expect(await view(token)).toMatchObject({ canCancel: false, reservation: { bookingStatus: 'cancelled' } });
    expect((await cancel(token)).status).toBe(200);
    expect(await guestCancels(booked.id)).toBe(1);

    // Unknown code, one character changed, empty: an invalid link, nothing to cancel.
    const altered = token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A');
    for (const code of ['AAAAAAAAAAAAAAAAAAAAAA', altered, 'short']) {
      expect((await publicClient().get(`/manage/${code}`)).status, code).toBe(404);
      expect((await cancel(code)).status, code).toBe(404);
    }
  });

  it('a no-show cannot be cancelled online', async () => {
    const booked = PublicReservationResult.parse(
      (await reserve(publicClient(), { date: '2026-09-22', time: '19:30', partySize: 2, email: 'no@test.nl' })).body,
    ).reservation;
    await r.reservations.markNoShow(r.scope, booked.id, { actorType: 'staff', actorId: r.adminId });
    const token = tokenOf(booked.manageUrl);
    expect(await view(token)).toMatchObject({ canCancel: false, reservation: { bookingStatus: 'no_show' } });
    const res = await cancel(token);
    expect(res.status).toBe(409);
    expect(err(res).code).toBe('INVALID_TRANSITION');
    expect((await staffGet(booked.id)).bookingStatus).toBe('no_show');
  });

  it('exactly on the deadline the cancellation is free; one minute later 409 CANCEL_WINDOW_CLOSED (acceptance 4)', async () => {
    const one = PublicReservationResult.parse(
      (await reserve(publicClient(), { date: '2026-09-23', time: '20:00', partySize: 2, email: 'exact1@test.nl' }))
        .body,
    ).reservation;
    const two = PublicReservationResult.parse(
      (await reserve(publicClient(), { date: '2026-09-23', time: '20:00', partySize: 2, email: 'exact2@test.nl' }))
        .body,
    ).reservation;
    // Exactly 24 hours before the arrival (20:00 CEST = 18:00 UTC).
    clock.advance(new Date('2026-09-22T18:00:00.000Z').getTime() - clock.now().getTime());
    expect(await view(tokenOf(one.manageUrl))).toMatchObject({
      canCancel: true,
      cancelUntil: '2026-09-22T18:00:00.000Z',
    });
    const onTime = await cancel(tokenOf(one.manageUrl));
    expect(onTime.status).toBe(200);
    expect(ManageView.parse(onTime.body).reservation.bookingStatus).toBe('cancelled');

    expect((await view(tokenOf(two.manageUrl))).canCancel).toBe(true);
    clock.advance(60_000);
    expect((await view(tokenOf(two.manageUrl))).canCancel).toBe(false);
    const late = await cancel(tokenOf(two.manageUrl));
    expect(late.status).toBe(409);
    expect(err(late).code).toBe('CANCEL_WINDOW_CLOSED');
    expect(err(late).message).toMatch(/contact the restaurant/);
    expect(err(late).message).not.toMatch(/fee|refund|charge/i);
    expect((await staffGet(two.id)).bookingStatus).toBe('confirmed');
    expect(await guestCancels(two.id)).toBe(0);
  });

  it('the cancellation window follows the setting: 2 hours instead of 24 (block B26; SET-001)', async () => {
    const put = async (cancelHours: number | null) => {
      const current = (await r.admin.send('get', r.path('/settings'))).body as {
        locationId: string;
        inherited: Record<string, { source: string; value: unknown }>;
      } & Record<string, unknown>;
      const { locationId: _l, inherited, ...local } = current;
      const overrides = Object.fromEntries(
        Object.entries(inherited).map(([key, v]) => [key, v.source === 'location' ? v.value : null]),
      );
      const res = await r.admin.send(
        'put',
        r.path('/settings'),
        { ...local, overrides: { ...overrides, cancelHours } },
        { headers: idempotency() },
      );
      expect(res.status, JSON.stringify(res.body)).toBe(200);
    };
    await put(2);
    try {
      expect((await publicClient().get(book(''))).body.cancelHours).toBe(2);
      const made = PublicReservationResult.parse(
        (await reserve(publicClient(), { date: '2026-10-06', time: '20:00', partySize: 2, email: 'twee-uur@test.nl' }))
          .body,
      ).reservation;
      // 20:00 CEST = 18:00 UTC; two hours before.
      expect(await view(tokenOf(made.manageUrl))).toMatchObject({
        canCancel: true,
        cancelUntil: '2026-10-06T16:00:00.000Z',
      });
    } finally {
      await put(null);
    }
  });

  it('the link expires at the planned end of the visit: 410 MANAGE_LINK_EXPIRED', async () => {
    const booked = PublicReservationResult.parse(
      (await reserve(publicClient(), { date: '2026-09-24', time: '17:00', partySize: 2, email: 'expiry@test.nl' }))
        .body,
    ).reservation;
    const end = new Date(booked.startAt).getTime() + booked.durationMinutes * 60_000;
    clock.advance(end - 1 - clock.now().getTime());
    expect((await publicClient().get(`/manage/${tokenOf(booked.manageUrl)}`)).status).toBe(200);
    clock.advance(1);
    const res = await publicClient().get(`/manage/${tokenOf(booked.manageUrl)}`);
    expect(res.status).toBe(410);
    expect(err(res).code).toBe('MANAGE_LINK_EXPIRED');
  });

  it('late cancellation (ZC item 1): off by default; when allowed, the guest cancels after the deadline and it is marked late', async () => {
    // Own phone numbers: every other booking in this file shares one phone, so a new e-mail with that
    // phone is not linked to a guest profile (ambiguous match) and there would be no counter to keep.
    const made = async (email: string, time: string, phone: string) =>
      PublicReservationResult.parse(
        (await reserve(publicClient(), { date: '2026-09-25', time, partySize: 2, email, phone })).body,
      ).reservation;
    const late = await made('te-laat@test.nl', '20:00', '+31 6 2000 0001');
    const begun = await made('begonnen@test.nl', '19:00', '+31 6 2000 0002');
    expect((await staffGet(late.id)).guestId).not.toBeNull();
    // One hour before the 20:00 arrival (18:00 UTC): the 24-hour deadline has passed.
    clock.advance(new Date('2026-09-25T17:00:00.000Z').getTime() - clock.now().getTime());
    // Off (the default): as before.
    expect(await view(tokenOf(late.manageUrl))).toMatchObject({ canCancel: false, lateCancel: false });
    expect(err(await cancel(tokenOf(late.manageUrl))).code).toBe('CANCEL_WINDOW_CLOSED');
    await allowLate(true);
    try {
      expect(await view(tokenOf(late.manageUrl))).toMatchObject({
        canCancel: true,
        lateCancel: true,
        canChange: false,
      });
      // 19:00 CEST = 17:00 UTC: the visit has begun, so no cancellation online, late or not.
      expect(await view(tokenOf(begun.manageUrl))).toMatchObject({ canCancel: false, lateCancel: false });
      const res = await cancel(tokenOf(late.manageUrl), publicClient(), { acceptLate: true });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(ManageView.parse(res.body).reservation.bookingStatus).toBe('cancelled');
      expect(await staffGet(late.id)).toMatchObject({ bookingStatus: 'cancelled', cancelledLate: true });
      const audit = await owner.query<{ after_json: { late?: boolean } }>(
        "SELECT after_json FROM audit_event WHERE entity_id = $1 AND action = 'reservation.cancel' AND actor_type = 'guest'",
        [late.id],
      );
      expect(audit.rows.map((row) => row.after_json.late)).toEqual([true]);
      // The guest's counter at this location (staff only) follows the mark.
      const counter = async () => {
        const guestId = (await staffGet(late.id)).guestId!;
        const row = await owner.query<{ n: number }>(
          'SELECT late_cancellations AS n FROM guest_location_data WHERE guest_id = $1 AND location_id = $2',
          [guestId, r.scope.locationId],
        );
        return row.rows[0]?.n ?? 0;
      };
      expect(await counter()).toBe(1);
      // Restoring clears the mark and lowers the counter.
      await r.reservations.restore(r.scope, late.id, { actorType: 'staff', actorId: r.adminId });
      expect(await staffGet(late.id)).toMatchObject({ bookingStatus: 'confirmed', cancelledLate: false });
      expect(await counter()).toBe(0);
      // Staff may mark their own cancellation as late (reservation.cancel; audited).
      const restored = await staffGet(late.id);
      const staffLate = await r.admin.send(
        'post',
        r.path(`/reservations/${late.id}/cancel`),
        { version: restored.version, late: true },
        { headers: idempotency() },
      );
      expect(staffLate.status, JSON.stringify(staffLate.body)).toBe(200);
      expect(Reservation.parse(staffLate.body)).toMatchObject({ bookingStatus: 'cancelled', cancelledLate: true });
      expect(await counter()).toBe(1);
      const staffAudit = await owner.query<{ after_json: { late?: boolean } }>(
        "SELECT after_json FROM audit_event WHERE entity_id = $1 AND action = 'reservation.cancel' AND actor_type = 'staff'",
        [late.id],
      );
      expect(staffAudit.rows.map((row) => row.after_json.late)).toEqual([true]);
      // The counter never goes below zero, even when it was corrected by hand in between.
      await owner.query('UPDATE guest_location_data SET late_cancellations = 0 WHERE location_id = $1', [
        r.scope.locationId,
      ]);
      await r.reservations.restore(r.scope, late.id, { actorType: 'staff', actorId: r.adminId });
      expect(await counter()).toBe(0);
      // The guest never sees the mark or the counter.
      expect(JSON.stringify((await publicClient().get(`/manage/${tokenOf(late.manageUrl)}`)).body)).not.toMatch(
        /cancelledLate|lateCancellations/,
      );
    } finally {
      await allowLate(false);
    }
  });
});

describe('an expired hold (acceptance 5)', () => {
  it('booking with an expired hold is 409 HOLD_EXPIRED with fresh offers', async () => {
    const client = publicClient();
    const hold = PublicHold.parse(
      (await client.post(book('/holds'), { date: '2026-09-30', time: '19:00', partySize: 2 })).body,
    );
    clock.advance(new Date(hold.expiresAt).getTime() - clock.now().getTime());
    const res = await reserve(client, { ...hold, email: 'expired@example.nl', holdId: hold.id });
    expect(res.status).toBe(409);
    const error = err(res);
    expect(error.code).toBe('HOLD_EXPIRED');
    expect(error.offers?.length).toBeGreaterThan(0);
    expect(error.offers).toContainEqual(expect.objectContaining({ time: '19:00', occurrence: null }));
  });
});

// ZC item 1 (Codex): the late-cancellation decision is taken under the reservation's lock, and a guest
// whose page still showed the free cancellation is asked again instead of being marked late. Last in the
// file: the clock moves to 2 October.
// Several staff and guest calls per test: 30 s, not the default 5 s, on a loaded machine.
describe(
  'late cancellation: decided under the lock, and only when confirmed as late (ZC item 1)',
  { timeout: 30_000 },
  () => {
    const cancel = (token: string, body: object) => publicClient().post(`/manage/${token}/cancel`, body);
    const made = async (email: string, phone: string) =>
      PublicReservationResult.parse(
        (await reserve(publicClient(), { date: '2026-10-02', time: '20:00', partySize: 2, email, phone })).body,
      ).reservation;
    const counter = async (guestId: string) => {
      const row = await owner.query<{ n: number }>(
        'SELECT late_cancellations AS n FROM guest_location_data WHERE guest_id = $1 AND location_id = $2',
        [guestId, r.scope.locationId],
      );
      return row.rows[0]?.n ?? 0;
    };
    // One hour before the 20:00 arrival (18:00 UTC): the 24-hour deadline has passed. Each test sets it
    // itself, so it does not depend on the order or on running alone (ZC item 1, Codex). The clock moves
    // at most 6 days at a time with a staff call in between: the staff session expires after 7 idle days.
    const pastDeadline = async () => {
      const target = new Date('2026-10-02T17:00:00.000Z').getTime();
      while (clock.now().getTime() < target) {
        clock.advance(Math.min(target - clock.now().getTime(), 6 * 86_400_000));
        expect((await r.admin.send('get', r.path('/settings'))).status).toBe(200);
      }
    };
    let moved: Awaited<ReturnType<typeof made>>;
    let unconfirmed: Awaited<ReturnType<typeof made>>;
    beforeAll(async () => {
      // Booked while the deadline is still ahead.
      moved = await made('verzet@test.nl', '+31 6 2000 0003');
      unconfirmed = await made('niet-bevestigd@test.nl', '+31 6 2000 0004');
    });

    it('a reschedule between the check and the cancellation counts: no late mark for a booking moved out of the deadline', async () => {
      const booked = moved;
      const guestId = (await staffGet(booked.id)).guestId!;
      expect(guestId).not.toBeNull();
      await pastDeadline();
      await allowLate(true);
      try {
        expect(ManageView.parse((await publicClient().get(`/manage/${tokenOf(booked.manageUrl)}`)).body)).toMatchObject(
          {
            lateCancel: true,
          },
        );
        // Staff move the booking two days later right after the guest's request was checked: the
        // deadline is then two days away, so the cancellation is free.
        const original = r.reservations.cancel.bind(r.reservations);
        const spy = vi.spyOn(r.reservations, 'cancel').mockImplementationOnce(async (...args) => {
          await owner.query(
            `UPDATE reservation SET start_at = start_at + interval '2 days', business_date = business_date + 2
            WHERE id = $1`,
            [booked.id],
          );
          return original(...args);
        });
        try {
          const res = await cancel(tokenOf(booked.manageUrl), { acceptLate: true });
          expect(res.status, JSON.stringify(res.body)).toBe(200);
        } finally {
          spy.mockRestore();
        }
        expect(await staffGet(booked.id)).toMatchObject({ bookingStatus: 'cancelled', cancelledLate: false });
        expect(await counter(guestId)).toBe(0);
      } finally {
        await allowLate(false);
      }
    });

    it('a late cancellation without the guest confirming it as late is refused and changes nothing', async () => {
      const booked = unconfirmed;
      const guestId = (await staffGet(booked.id)).guestId!;
      expect(guestId).not.toBeNull();
      await pastDeadline();
      await allowLate(true);
      try {
        // The page was opened before the deadline and shows the free cancellation; the deadline has passed since.
        const refused = await cancel(tokenOf(booked.manageUrl), {});
        expect(refused.status, JSON.stringify(refused.body)).toBe(409);
        expect(err(refused).code).toBe('LATE_CANCEL_NOT_CONFIRMED');
        expect(await staffGet(booked.id)).toMatchObject({ bookingStatus: 'confirmed', cancelledLate: false });
        expect(await counter(guestId)).toBe(0);
        // The fresh page shows the warning; confirmed as late, it is cancelled and marked late.
        const res = await cancel(tokenOf(booked.manageUrl), { acceptLate: true });
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(await staffGet(booked.id)).toMatchObject({ bookingStatus: 'cancelled', cancelledLate: true });
        expect(await counter(guestId)).toBe(1);
      } finally {
        await allowLate(false);
      }
    });
  },
);
