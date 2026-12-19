import type { INestApplication } from '@nestjs/common';
import {
  ErrorEnvelope,
  GiftCardProduct,
  ManageView,
  PublicHold,
  PublicReservationResult,
  Reservation,
  SoldGiftCard,
} from '@guestit/contracts';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { packageProduct } from '../gift-cards/gift-cards-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp, TestCaptcha } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// DR-191 (BG) — an online booking by a blocked guest becomes a request.
//
// A guest's own online booking (the booking page with or without a hold, the
// Google-tagged link, a package booked with its gift card code) whose contact
// links to a blocked guest is stored as `request` without a table, audited
// `reservation.blocked_guest_request`. "Blocked" follows merges: the canonical
// profile or any profile merged into it. The guest notices nothing: the answer,
// its status code, the manage page and the queued mail are those of any other
// request (a group request is the comparison). The guest cannot change it into
// a confirmed booking; staff can confirm it. Staff see `guestBlocked` on the
// staff Reservation only; staff bookings are unchanged.
//
// The restaurant (capacity-setup.ts): dinner 17:00–22:00 every day (online
// too); Kamer K1, K2 (4); Serre S1, S2 (2) and S1+S2 (4); Europe/Amsterdam.
// The online maximum is 4 here, so a party of 6 is a group request.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
const KEY = 'bg-a';
const slug = `pub-${KEY}`;
const clock = new FakeClock(new Date('2026-09-20T10:00:00.000Z')); // Sunday 20 September, 12:00 in Amsterdam
let ips = 0;
const freshIp = () => `198.51.100.${(ips += 1)}`;
const err = (res: request.Response) => ErrorEnvelope.parse(res.body).error;
const tokenOf = (url: string) => url.slice(url.lastIndexOf('/') + 1);
// Every e-mail address gets its own phone: a phone already held by a guest with another e-mail is a
// matching conflict, and such a booking is linked to no guest at all (DR-26).
const phones = new Map<string, string>();
const phoneOf = (email: string) => {
  if (!phones.has(email)) phones.set(email, `+31 6 ${String(12_340_000 + phones.size).padStart(8, '0')}`);
  return phones.get(email)!;
};

function guestClient(ip = freshIp()) {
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

interface Booking {
  date: string;
  time: string;
  partySize: number;
  email: string;
  phone?: string;
  holdId?: string;
  ref?: string;
  giftCardCode?: string;
}

const bodyOf = (b: Booking) => ({
  date: b.date,
  time: b.time,
  partySize: b.partySize,
  language: 'nl',
  guest: { name: 'Gast', email: b.email, phone: b.phone ?? phoneOf(b.email) },
  ...(b.holdId ? { holdId: b.holdId } : {}),
  ...(b.ref ? { ref: b.ref } : {}),
  ...(b.giftCardCode ? { giftCardCode: b.giftCardCode } : {}),
});

const reserve = (b: Booking, client = guestClient(), headers?: Record<string, string>) =>
  client.post(`/public/book/${slug}/reservations`, bodyOf(b), headers);

async function booked(b: Booking, client = guestClient()) {
  const res = await reserve(b, client);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { res, reservation: PublicReservationResult.parse(res.body).reservation };
}

async function staffGet(id: string): Promise<Reservation> {
  const res = await r.admin.send('get', r.path(`/reservations/${id}`));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return Reservation.parse(res.body);
}

const view = async (token: string) => {
  const res = await guestClient().get(`/manage/${token}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return { raw: res.body as unknown, parsed: ManageView.parse(res.body) };
};

async function templates(reservationId: string): Promise<string[]> {
  const { rows } = await owner.query<{ template: string }>(
    `SELECT template FROM notification WHERE reservation_id = $1 AND channel = 'email' ORDER BY template`,
    [reservationId],
  );
  return rows.map((row) => row.template);
}

async function audits(reservationId: string, action = 'reservation.blocked_guest_request') {
  const { rows } = await owner.query<{ actor_type: string; before: unknown; after: unknown }>(
    `SELECT actor_type, before_json AS before, after_json AS after FROM audit_event WHERE entity_id = $1 AND action = $2`,
    [reservationId, action],
  );
  return rows;
}

/** A guest profile made by a first (confirmed) online booking, then blocked or not, directly in the database. */
async function profile(email: string, blocked: boolean, date = '2026-09-21'): Promise<string> {
  const { reservation } = await booked({ date, time: '17:00', partySize: 2, email });
  const id = (await staffGet(reservation.id)).guestId;
  expect(id, 'the booking links a guest profile').not.toBeNull();
  await owner.query('UPDATE guest SET blocked = $2 WHERE id = $1', [id, blocked]);
  return id!;
}

async function guestVersion(id: string): Promise<number> {
  const { rows } = await owner.query<{ version: number }>('SELECT version FROM guest WHERE id = $1', [id]);
  return rows[0]!.version;
}

async function merge(targetId: string, sourceId: string): Promise<void> {
  const res = await r.admin.send(
    'post',
    `/orgs/${r.scope.organisationId}/guests/${targetId}/merge`,
    {
      sourceGuestId: sourceId,
      version: await guestVersion(targetId),
      sourceVersion: await guestVersion(sourceId),
      reason: 'Zelfde persoon',
    },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

/** Every key path of a JSON value, so two answers can be compared by shape. */
function shape(value: unknown, path = ''): string[] {
  if (value === null || typeof value !== 'object') return [`${path}:${value === null ? 'null' : typeof value}`];
  if (Array.isArray(value)) return [`${path}:array`];
  return Object.entries(value as Record<string, unknown>)
    .flatMap(([key, inner]) => shape(inner, `${path}.${key}`))
    .sort();
}

const BLOCKED = 'geblokkeerd@example.nl';

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  process.env.PUBLIC_BOOKING_BASE_URL = 'https://reserve.test.invalid/';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, captcha: new TestCaptcha() });
  r = await restaurant(app, KEY);
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  await owner.query(
    `INSERT INTO location_reservation_settings (organisation_id, location_id, online_max_party)
     VALUES ($1, $2, 4)
     ON CONFLICT (location_id) DO UPDATE SET online_max_party = 4, version = location_reservation_settings.version + 1`,
    [r.scope.organisationId, r.scope.locationId],
  );
  await profile(BLOCKED, true);
}, 180_000);

afterAll(async () => {
  delete process.env.TRUST_PROXY;
  delete process.env.PUBLIC_BOOKING_BASE_URL;
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('the booking page (no hold)', () => {
  it('a blocked guest: a request without a table, request_received queued, audited; staff see the block', async () => {
    const { reservation } = await booked({ date: '2026-09-24', time: '19:00', partySize: 2, email: BLOCKED });
    expect(reservation.bookingStatus).toBe('request');
    const stored = await staffGet(reservation.id);
    expect(stored).toMatchObject({ bookingStatus: 'request', seatId: null, assignment: null, guestBlocked: true });
    expect(stored.channel).toBe('online');
    const assignments = await owner.query('SELECT 1 FROM table_assignment WHERE reservation_id = $1', [reservation.id]);
    expect(assignments.rowCount).toBe(0);
    expect(await templates(reservation.id)).toEqual(['request_received']);
    const rows = await audits(reservation.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actor_type: 'guest',
      before: { bookingStatus: 'confirmed' },
      after: { bookingStatus: 'request', seatId: null, guestId: stored.guestId },
    });
    // The table the check chose stays free: another guest books it at the same time.
    const other = await booked({ date: '2026-09-24', time: '19:00', partySize: 2, email: 'naast@example.nl' });
    expect(other.reservation.bookingStatus).toBe('confirmed');
  });

  it('a guest who is not blocked is unchanged: confirmed, seated, the confirmation and reminder, no audit row', async () => {
    const { reservation } = await booked({
      date: '2026-09-25',
      time: '19:00',
      partySize: 2,
      email: 'gewoon@example.nl',
    });
    expect(reservation.bookingStatus).toBe('confirmed');
    const stored = await staffGet(reservation.id);
    expect(stored.seatId).not.toBeNull();
    expect(stored.guestBlocked).toBe(false);
    const planned = await templates(reservation.id);
    expect(planned).toContain('confirmation');
    expect(planned).not.toContain('request_received');
    expect(await audits(reservation.id)).toHaveLength(0);
  });

  it('the answer is that of a group request: same status code, same shape, same fields; no hint of the block', async () => {
    const blocked = await booked({ date: '2026-09-26', time: '19:00', partySize: 2, email: BLOCKED });
    const group = await booked({ date: '2026-09-26', time: '19:00', partySize: 6, email: 'groep@example.nl' });
    expect(blocked.res.status).toBe(group.res.status);
    expect(shape(blocked.res.body)).toEqual(shape(group.res.body));
    const strip = (x: Record<string, unknown>) => {
      // The party (and so the stay it gets) differs on purpose: a group request needs a larger party.
      const { id: _id, manageUrl, partySize: _p, durationMinutes: _d, ...rest } = x;
      return { ...rest, manageUrl: String(manageUrl).replace(/[^/]+$/, 'TOKEN') };
    };
    expect(strip(blocked.reservation)).toEqual(strip(group.reservation));
    expect(JSON.stringify(blocked.res.body)).not.toMatch(/block/i);
    // The same headers a guest's browser could read (no extra header for the blocked one).
    const headerNames = (res: request.Response) =>
      Object.keys(res.headers)
        .filter((name) => !['date', 'etag', 'content-length', 'x-request-id', 'x-correlation-id'].includes(name))
        .sort();
    expect(headerNames(blocked.res)).toEqual(headerNames(group.res));
    // The same mail: request_received only, for both.
    expect(await templates(blocked.reservation.id)).toEqual(await templates(group.reservation.id));
  });

  it('the manage page is that of a group request: no change possible, cancellation possible, nothing about the block', async () => {
    const blocked = await booked({ date: '2026-09-27', time: '19:00', partySize: 2, email: BLOCKED });
    const group = await booked({ date: '2026-09-27', time: '19:00', partySize: 6, email: 'groep2@example.nl' });
    const a = await view(tokenOf(blocked.reservation.manageUrl));
    const b = await view(tokenOf(group.reservation.manageUrl));
    expect(shape(a.raw)).toEqual(shape(b.raw));
    expect(a.parsed).toMatchObject({ canChange: false, canCancel: true, reservation: { bookingStatus: 'request' } });
    // Only the party and its stay differ (a group request needs a larger party).
    const same = (v: ManageView) => ({ ...v, reservation: { ...v.reservation, partySize: 0, durationMinutes: 0 } });
    expect(same(a.parsed)).toEqual(same(b.parsed));
    expect(JSON.stringify(a.raw)).not.toMatch(/block/i);
  });

  it('a replay (same Idempotency-Key) answers the same request, still without a hint', async () => {
    const client = guestClient();
    const key = idempotency();
    const first = await reserve({ date: '2026-09-28', time: '19:00', partySize: 2, email: BLOCKED }, client, key);
    const again = await reserve({ date: '2026-09-28', time: '19:00', partySize: 2, email: BLOCKED }, client, key);
    expect(first.status).toBe(201);
    expect(again.status).toBe(201);
    const a = PublicReservationResult.parse(first.body).reservation;
    const b = PublicReservationResult.parse(again.body).reservation;
    expect(b.id).toBe(a.id);
    expect(b.bookingStatus).toBe('request');
    expect(JSON.stringify(again.body)).not.toMatch(/block/i);
    expect(await audits(a.id)).toHaveLength(1);
  });

  it('the public booking facts say nothing about blocked guests', async () => {
    const res = await guestClient().get(`/public/book/${slug}`);
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toMatch(/block/i);
  });
});

describe('the booking page with a hold', () => {
  it('a blocked guest: the hold is consumed, the booking is a request without the held table, which is free again', async () => {
    const client = guestClient();
    const hold = PublicHold.parse(
      (await client.post(`/public/book/${slug}/holds`, { date: '2026-09-29', time: '19:00', partySize: 2 })).body,
    );
    const { reservation } = await booked({ ...hold, email: BLOCKED, holdId: hold.id }, client);
    expect(reservation.bookingStatus).toBe('request');
    expect(await staffGet(reservation.id)).toMatchObject({ seatId: null, guestBlocked: true });
    const consumed = await owner.query<{ consumed_by_reservation_id: string; table_id: string }>(
      'SELECT consumed_by_reservation_id, table_id FROM capacity_hold WHERE id = $1',
      [hold.id],
    );
    expect(consumed.rows[0]!.consumed_by_reservation_id).toBe(reservation.id);
    const heldTable = consumed.rows[0]!.table_id;
    // The held table is free: a staff booking takes exactly that table at that time.
    const staff = await r.admin.send(
      'post',
      r.path('/reservations'),
      {
        date: '2026-09-29',
        time: '19:00',
        partySize: 2,
        channel: 'counter',
        seat: { type: 'table', id: heldTable },
        guest: { name: 'Ander' },
      },
      { headers: idempotency() },
    );
    expect(staff.status, JSON.stringify(staff.body)).toBe(201);
    expect(await audits(reservation.id)).toHaveLength(1);
  });

  it('a guest who is not blocked keeps the held table', async () => {
    const client = guestClient();
    const hold = PublicHold.parse(
      (await client.post(`/public/book/${slug}/holds`, { date: '2026-09-29', time: '20:00', partySize: 2 })).body,
    );
    const { reservation } = await booked({ ...hold, email: 'hold-ok@example.nl', holdId: hold.id }, client);
    expect(reservation.bookingStatus).toBe('confirmed');
    expect((await staffGet(reservation.id)).seatId).not.toBeNull();
  });
});

describe('merged profiles', () => {
  it('a blocked profile merged into an unblocked one: the survivor counts as blocked', async () => {
    const survivor = await profile('blijft1@example.nl', false, '2026-09-22');
    const source = await profile('opgegaan1@example.nl', true, '2026-09-22');
    await merge(survivor, source);
    const { reservation } = await booked({
      date: '2026-09-30',
      time: '19:00',
      partySize: 2,
      email: 'blijft1@example.nl',
    });
    expect(reservation.bookingStatus).toBe('request');
    expect(await staffGet(reservation.id)).toMatchObject({ guestId: survivor, seatId: null, guestBlocked: true });
  });

  it('staff unblocked the survivor, but a profile merged into it is still blocked: still a request', async () => {
    const survivor = await profile('blijft2@example.nl', false, '2026-09-22');
    const source = await profile('opgegaan2@example.nl', true, '2026-09-22');
    await merge(survivor, source);
    await owner.query('UPDATE guest SET blocked = false WHERE id = $1', [survivor]);
    const { reservation } = await booked({
      date: '2026-09-30',
      time: '19:30',
      partySize: 2,
      email: 'blijft2@example.nl',
    });
    expect(reservation.bookingStatus).toBe('request');
    expect(await staffGet(reservation.id)).toMatchObject({ seatId: null, guestBlocked: true });
  });

  it('a blocked survivor with an unblocked profile merged into it: a request', async () => {
    const survivor = await profile('blijft3@example.nl', true, '2026-09-23');
    const source = await profile('opgegaan3@example.nl', false, '2026-09-23');
    await merge(survivor, source);
    const { reservation } = await booked({
      date: '2026-10-01',
      time: '19:00',
      partySize: 2,
      email: 'blijft3@example.nl',
    });
    expect(reservation.bookingStatus).toBe('request');
  });

  it('staff see the block of the canonical profile on a reservation still linked to a merged profile', async () => {
    const canonical = await profile('kanon@example.nl', true, '2026-09-23');
    const { reservation } = await booked({ date: '2026-10-01', time: '20:00', partySize: 2, email: 'oud@example.nl' });
    const old = (await staffGet(reservation.id)).guestId;
    expect(old).not.toBeNull();
    expect((await staffGet(reservation.id)).guestBlocked).toBe(false);
    // The merge itself moves reservations to the survivor (DR-64); this state is made directly.
    await owner.query('UPDATE guest SET merged_into_id = $2 WHERE id = $1', [old!, canonical]);
    expect((await staffGet(reservation.id)).guestBlocked).toBe(true);
  });
});

/** Staff (un)block a guest through the guest route (PUT: every other field sent back as it is). */
async function setBlocked(id: string, blocked: boolean): Promise<void> {
  const path = `/orgs/${r.scope.organisationId}/guests/${id}`;
  const current = await r.admin.send('get', path);
  expect(current.status, JSON.stringify(current.body)).toBe(200);
  const g = current.body as {
    name: string;
    email: string | null;
    phone: string | null;
    language: string | null;
    tags: string[];
    notes: string | null;
    version: number;
  };
  const res = await r.admin.send(
    'put',
    path,
    {
      name: g.name,
      email: g.email,
      phone: g.phone,
      language: g.language,
      tags: g.tags,
      notes: g.notes,
      blocked,
      version: g.version,
    },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

const unblock = (id: string) => setBlocked(id, false);

async function blockedOf(ids: string[]): Promise<boolean[]> {
  const { rows } = await owner.query<{ id: string; blocked: boolean }>(
    'SELECT id, blocked FROM guest WHERE id = ANY($1::uuid[])',
    [ids],
  );
  return ids.map((id) => rows.find((row) => row.id === id)!.blocked);
}

async function familyAudits(id: string) {
  const { rows } = await owner.query<{ after: unknown }>(
    `SELECT after_json AS after FROM audit_event WHERE entity_id = $1 AND action = 'guest.updated'`,
    [id],
  );
  return rows.map((row) => row.after);
}

describe('unblocking a merged guest clears the whole family (BG-2)', () => {
  it('a blocked source merged into the survivor: after the unblock the guest is not blocked and books directly again', async () => {
    const survivor = await profile('vrij1@example.nl', false, '2026-09-24');
    const source = await profile('vrij1-oud@example.nl', true, '2026-09-24');
    await merge(survivor, source);
    const before = await booked({ date: '2026-10-08', time: '19:00', partySize: 2, email: 'vrij1@example.nl' });
    expect(before.reservation.bookingStatus).toBe('request');
    expect((await staffGet(before.reservation.id)).guestBlocked).toBe(true);

    await unblock(survivor);
    expect(await blockedOf([survivor, source])).toEqual([false, false]);
    // Derived on every read: the earlier request no longer shows the block (it stays a request until staff confirm).
    expect(await staffGet(before.reservation.id)).toMatchObject({ bookingStatus: 'request', guestBlocked: false });
    const after = await booked({ date: '2026-10-08', time: '20:00', partySize: 2, email: 'vrij1@example.nl' });
    expect(after.reservation.bookingStatus).toBe('confirmed');
    const stored = await staffGet(after.reservation.id);
    expect(stored.seatId).not.toBeNull();
    expect(stored.guestBlocked).toBe(false);
    expect(await audits(after.reservation.id)).toHaveLength(0);
    // One audit row for the merged profile the unblock cleared, naming the survivor; no values.
    expect(await familyAudits(source)).toContainEqual({ fields: ['blocked'], unblockedWith: survivor });
  });

  it('a survivor already unblocked while a merged profile stayed blocked: saving it unblocked clears the family', async () => {
    const survivor = await profile('vrij2@example.nl', false, '2026-09-25');
    const source = await profile('vrij2-oud@example.nl', true, '2026-09-25');
    await merge(survivor, source);
    // The state before BG-2: only the survivor was unblocked.
    await owner.query('UPDATE guest SET blocked = false WHERE id = $1', [survivor]);
    expect(await blockedOf([survivor, source])).toEqual([false, true]);
    await unblock(survivor);
    expect(await blockedOf([survivor, source])).toEqual([false, false]);
    const { reservation } = await booked({
      date: '2026-10-09',
      time: '19:00',
      partySize: 2,
      email: 'vrij2@example.nl',
    });
    expect(reservation.bookingStatus).toBe('confirmed');
    expect(await familyAudits(source)).toContainEqual({ fields: ['blocked'], unblockedWith: survivor });
  });

  it('blocking stays per profile: blocking the survivor does not touch a merged profile', async () => {
    const survivor = await profile('vrij3@example.nl', false, '2026-09-26');
    const source = await profile('vrij3-oud@example.nl', false, '2026-09-26');
    await merge(survivor, source);
    await setBlocked(survivor, true);
    expect(await blockedOf([survivor, source])).toEqual([true, false]);
    expect(await familyAudits(source)).toEqual([]);
  });
});

describe('the guest cannot make it a confirmed booking; staff can', () => {
  it('a change from the manage page is refused (409 CHANGE_NOT_ALLOWED), as for a group request, and it stays a request', async () => {
    const { reservation } = await booked({ date: '2026-10-02', time: '19:00', partySize: 3, email: BLOCKED });
    const token = tokenOf(reservation.manageUrl);
    for (const change of [
      { date: '2026-10-02', time: '20:00', partySize: 3 },
      { date: '2026-10-03', time: '19:00', partySize: 3 },
      { date: '2026-10-02', time: '19:00', partySize: 2 },
    ]) {
      const res = await guestClient().post(`/manage/${token}/change`, change);
      expect(res.status, JSON.stringify(res.body)).toBe(409);
      expect(err(res).code).toBe('CHANGE_NOT_ALLOWED');
    }
    expect(await staffGet(reservation.id)).toMatchObject({
      bookingStatus: 'request',
      seatId: null,
      date: '2026-10-02',
      time: '19:00',
      partySize: 3,
    });
  });

  it('staff confirm it with the existing confirm, at a table', async () => {
    const { reservation } = await booked({ date: '2026-10-04', time: '19:00', partySize: 2, email: BLOCKED });
    const current = await staffGet(reservation.id);
    const res = await r.admin.send(
      'post',
      r.path(`/reservations/${reservation.id}/confirm`),
      { version: current.version, seat: { type: 'table', id: r.s1.id } },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await staffGet(reservation.id)).toMatchObject({
      bookingStatus: 'confirmed',
      seatId: r.s1.id,
      guestBlocked: true,
    });
    expect(await templates(reservation.id)).toContain('request_confirmed');
  });
});

describe('staff bookings are unchanged', () => {
  it('a staff booking for a blocked guest (counter or online channel) stays as staff ask', async () => {
    for (const [channel, table] of [
      ['counter', r.k1.id],
      ['online', r.k2.id],
    ] as const) {
      const res = await r.admin.send(
        'post',
        r.path('/reservations'),
        {
          date: '2026-10-05',
          time: '19:00',
          partySize: 2,
          channel,
          seat: { type: 'table', id: table },
          guest: { name: 'Gast', email: BLOCKED },
        },
        { headers: idempotency() },
      );
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      const created = Reservation.parse(res.body.reservation);
      expect(created).toMatchObject({ bookingStatus: 'confirmed', seatId: table, guestBlocked: true });
      expect(await audits(created.id)).toHaveLength(0);
    }
  });
});

describe('other online routes', () => {
  it('the Google-tagged link (ref=google): a request without a table', async () => {
    const { reservation } = await booked({
      date: '2026-10-06',
      time: '19:00',
      partySize: 2,
      email: BLOCKED,
      ref: 'google',
    });
    expect(reservation.bookingStatus).toBe('request');
    expect(await staffGet(reservation.id)).toMatchObject({ source: 'google', seatId: null, guestBlocked: true });
    expect(await audits(reservation.id)).toHaveLength(1);
  });

  it('a package booked with its gift card code: a request without a table; the package is still reserved', async () => {
    const type = await r.admin.send(
      'post',
      r.path('/reservation-types'),
      { name: 'Chef’s table', colour: '#AA3311', active: true },
      { headers: idempotency() },
    );
    expect(type.status, JSON.stringify(type.body)).toBe(201);
    const product = await r.admin.send(
      'post',
      r.path('/gift-card-products'),
      { ...packageProduct, reservationTypeId: type.body.id as string },
      { headers: idempotency() },
    );
    expect(product.status, JSON.stringify(product.body)).toBe(201);
    const sold = await r.admin.send(
      'post',
      r.path('/gift-cards'),
      {
        productId: GiftCardProduct.parse(product.body).id,
        buyerName: 'Koper',
        buyerEmail: 'koper@example.test',
        paymentMethod: 'till',
      },
      { headers: idempotency() },
    );
    expect(sold.status, JSON.stringify(sold.body)).toBe(201);
    const code = (SoldGiftCard.parse(sold.body) as SoldGiftCard & { code: string }).code;
    const { reservation } = await booked({
      date: '2026-10-07',
      time: '19:00',
      partySize: 2,
      email: BLOCKED,
      giftCardCode: code,
    });
    expect(reservation.bookingStatus).toBe('request');
    expect(await staffGet(reservation.id)).toMatchObject({ seatId: null, guestBlocked: true });
    const line = await r.admin.send('get', r.path(`/reservations/${reservation.id}/gift-card`));
    expect(line.status, JSON.stringify(line.body)).toBe(200);
    expect(line.body.line).toMatchObject({ claim: { kind: 'package', status: 'reserved' } });
  });
});
