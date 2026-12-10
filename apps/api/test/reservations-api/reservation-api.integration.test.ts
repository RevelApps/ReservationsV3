import type { INestApplication } from '@nestjs/common';
import {
  DaySummaryList,
  SwapTablesResult,
  IDEMPOTENT_REPLAYED_HEADER,
  Reservation,
  ReservationList,
  ReservationReminder,
  ReservationAgreement,
  ReservationAgreementList,
  ReservationResult,
} from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';

// Block B15 against a real database with the production wiring: the staff
// reservation routes — create (with guest matching), read, list, change,
// cancel, visit — idempotency (acceptance 2), the stale version (acceptance
// 3), capacity conflicts as 409, permissions and scope checked by the API
// (acceptance 7), and a guest merge re-pointing reservations (register DR-64).
//
// The restaurant (capacity-setup.ts): dinner 17:00–22:00 every day; Kamer K1,
// K2 (4 seats each); Serre S1, S2 (2 each) and S1+S2 (4); Europe/Amsterdam.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-20T10:00:00.000Z')); // Sunday 20 September
const DATE = '2026-09-24'; // Thursday

const table = (id: string) => ({ type: 'table', id });
const body = (extra: Record<string, unknown> = {}) => ({
  date: DATE,
  time: '19:00',
  partySize: 2,
  channel: 'counter',
  seat: table(r.s1.id),
  ...extra,
});

async function create(extra: Record<string, unknown> = {}, headers = idempotency()) {
  return r.admin.send('post', r.path('/reservations'), body(extra), { headers });
}

async function count(sql: string, params: unknown[]): Promise<number> {
  const { rows } = await owner.query<{ n: string }>(sql, params);
  return Number(rows[0]!.n);
}

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'res-api-a');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('create and guest matching', () => {
  it('creates a reservation at a table; a new contact gets a guest profile', async () => {
    const res = await create({ guest: { name: 'Anna Jansen', email: 'anna@example.nl', phone: '06 12345678' } });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const result = ReservationResult.parse(res.body);
    expect(result.reservation).toMatchObject({
      date: DATE,
      time: '19:00',
      businessDate: DATE,
      seatId: r.s1.id,
      zoneId: r.serre.id,
      bookingStatus: 'confirmed',
      visitStatus: 'expected',
      channel: 'counter',
      source: 'manual',
      version: 1,
      guest: { name: 'Anna Jansen', email: 'anna@example.nl', phone: '+31612345678' },
    });
    expect(result.guestLink).toBe('created');
    expect(result.reservation.guestId).not.toBeNull();
    await r.admin.send('post', r.path(`/reservations/${result.reservation.id}/cancel`), {}, { headers: idempotency() });
  });

  it('the same email or phone links to that guest; never the name', async () => {
    const first = ReservationResult.parse(
      (await create({ seat: table(r.s2.id), guest: { name: 'Bob', email: 'bob@example.nl' } })).body,
    );
    const again = await create({ seat: table(r.k1.id), guest: { name: 'Robert', email: 'BOB@Example.NL' } });
    expect(again.status).toBe(201);
    const second = ReservationResult.parse(again.body);
    expect(second.guestLink).toBe('matched');
    expect(second.reservation.guestId).toBe(first.reservation.guestId);
    const namesake = ReservationResult.parse(
      (await create({ seat: table(r.k2.id), guest: { name: 'Bob', email: 'other-bob@example.nl' } })).body,
    );
    expect(namesake.reservation.guestId).not.toBe(first.reservation.guestId);
    for (const id of [first, second, namesake].map((x) => x.reservation.id)) {
      await r.admin.send('post', r.path(`/reservations/${id}/cancel`), {}, { headers: idempotency() });
    }
  });

  it('conflicting evidence (email of one guest, phone of another) is left unlinked with the contact kept', async () => {
    const a = ReservationResult.parse(
      (await create({ seat: table(r.s1.id), guest: { name: 'Cas', email: 'cas@example.nl' } })).body,
    );
    const b = ReservationResult.parse(
      (await create({ seat: table(r.s2.id), guest: { name: 'Dirk', phone: '0687654321' } })).body,
    );
    const res = await create({
      seat: table(r.k1.id),
      guest: { name: 'Cas?', email: 'cas@example.nl', phone: '0687654321' },
    });
    expect(res.status).toBe(201);
    const mixed = ReservationResult.parse(res.body);
    expect(mixed.guestLink).toBe('unlinked');
    expect(mixed.reservation.guestId).toBeNull();
    // FEAT-023: no name parts were given, so they are null.
    expect(mixed.reservation.guest).toEqual({
      name: 'Cas?',
      email: 'cas@example.nl',
      phone: '+31687654321',
      salutation: null,
      firstName: null,
      lastName: null,
      companyName: null,
    });
    for (const id of [a, b, mixed].map((x) => x.reservation.id)) {
      await r.admin.send('post', r.path(`/reservations/${id}/cancel`), {}, { headers: idempotency() });
    }
  });

  it('a zone without a table, a note and tags; an invalid phone is refused', async () => {
    const res = await create({ seat: { type: 'zone', id: r.kamer.id }, note: 'Window please', tags: ['vip', 'vip'] });
    expect(res.status).toBe(201);
    const made = ReservationResult.parse(res.body).reservation;
    expect(made).toMatchObject({ seatId: null, zoneId: r.kamer.id, note: 'Window please', tags: ['vip'], guest: null });
    const bad = await create({ guest: { name: 'X', phone: '12345678' } });
    expect(bad.status).toBe(422);
    expect(errorOf(bad).details).toEqual([{ field: 'guest.phone', code: 'invalid_phone' }]);
    await r.admin.send('post', r.path(`/reservations/${made.id}/cancel`), {}, { headers: idempotency() });
  });

  it('refuses fields the client may not set (mass assignment) and offers before FEAT-007', async () => {
    for (const extra of [
      { id: r.k1.id },
      { version: 2 },
      { organisationId: r.scope.organisationId },
      { visitStatus: 'seated' },
      { offerId: r.k1.id },
    ]) {
      const res = await create(extra);
      expect(res.status, JSON.stringify(extra)).toBe(422);
    }
  });

  it('a capacity refusal that depends on other bookings is 409 CAPACITY_CHANGED; one on the request is 422', async () => {
    const first = ReservationResult.parse((await create({ seat: table(r.k1.id), time: '20:00' })).body);
    const taken = await create({ seat: table(r.k1.id), time: '20:30' });
    expect(taken.status).toBe(409);
    expect(errorOf(taken)).toMatchObject({ code: 'CAPACITY_CHANGED', details: [{ field: 'seatId', code: 'overlap' }] });
    const tooMany = await create({ seat: table(r.s1.id), partySize: 4 });
    expect(tooMany.status).toBe(422);
    expect(errorOf(tooMany).details).toContainEqual({ field: 'seatId', code: 'too-small' });
    await r.admin.send('post', r.path(`/reservations/${first.reservation.id}/cancel`), {}, { headers: idempotency() });
  });
});

describe('idempotency (acceptance 2)', () => {
  it('the same key returns the same answer without a second reservation; another body is IDEMPOTENCY_MISMATCH', async () => {
    const headers = idempotency();
    const before = await count('SELECT count(*) AS n FROM reservation WHERE location_id = $1', [r.scope.locationId]);
    const first = await create({ seat: table(r.k2.id), time: '18:00' }, headers);
    expect(first.status).toBe(201);
    const again = await create({ seat: table(r.k2.id), time: '18:00' }, headers);
    expect(again.status).toBe(201);
    expect(again.body).toEqual(first.body);
    expect(again.headers[IDEMPOTENT_REPLAYED_HEADER.toLowerCase()]).toBe('true');
    expect(await count('SELECT count(*) AS n FROM reservation WHERE location_id = $1', [r.scope.locationId])).toBe(
      before + 1,
    );
    const other = await create({ seat: table(r.k2.id), time: '18:15' }, headers);
    expect(other.status).toBe(409);
    expect(errorOf(other).code).toBe('IDEMPOTENCY_MISMATCH');
    // A refusal is not stored: the same key may try again once the reason is gone.
    const refusedKey = idempotency();
    const refused = await create({ seat: table(r.k2.id), time: '18:30' }, refusedKey);
    expect(refused.status).toBe(409);
    await r.admin.send(
      'post',
      r.path(`/reservations/${ReservationResult.parse(first.body).reservation.id}/cancel`),
      {},
      {
        headers: idempotency(),
      },
    );
    const retried = await create({ seat: table(r.k2.id), time: '18:30' }, refusedKey);
    expect(retried.status).toBe(201);
    await r.admin.send(
      'post',
      r.path(`/reservations/${ReservationResult.parse(retried.body).reservation.id}/cancel`),
      {},
      {
        headers: idempotency(),
      },
    );
  });

  it('a mutation without an Idempotency-Key is refused', async () => {
    const res = await r.admin.send('post', r.path('/reservations'), body());
    expect(res.status).toBe(400);
    expect(errorOf(res).code).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });
});

describe('read, list and change', () => {
  let made: Reservation;

  beforeAll(async () => {
    made = ReservationResult.parse(
      (await create({ seat: table(r.k1.id), time: '17:30', guest: { name: 'Eva de Vries', email: 'eva@example.nl' } }))
        .body,
    ).reservation;
  });

  it('reads one reservation; an unknown or malformed id is 404', async () => {
    const res = await r.admin.send('get', r.path(`/reservations/${made.id}`));
    expect(res.status).toBe(200);
    expect(Reservation.parse(res.body)).toEqual(made);
    expect((await r.admin.send('get', r.path('/reservations/0192f0a0-0000-7000-8000-00000000ffff'))).status).toBe(404);
    expect((await r.admin.send('get', r.path('/reservations/nope'))).status).toBe(404);
  });

  it('lists a business date with filters', async () => {
    const zoneOnly = ReservationResult.parse(
      (await create({ seat: { type: 'zone', id: r.serre.id }, time: '21:00' })).body,
    ).reservation;
    const list = async (query: string) =>
      ReservationList.parse((await r.admin.send('get', r.path(`/reservations?businessDate=${DATE}${query}`))).body)
        .items;
    const ids = (items: Reservation[]) => items.map((item) => item.id);
    expect(ids(await list(''))).toEqual(expect.arrayContaining([made.id, zoneOnly.id]));
    expect(ids(await list('&q=eva'))).toEqual([made.id]);
    expect(ids(await list('&q=EVA@exam'))).toEqual([made.id]);
    expect(ids(await list('&unassigned=true'))).toEqual([zoneOnly.id]);
    expect(ids(await list(`&zone=${r.serre.id}&status=confirmed`))).toEqual([zoneOnly.id]);
    expect(ids(await list('&status=no_show'))).toEqual([]);
    const missingDate = await r.admin.send('get', r.path('/reservations'));
    expect(missingDate.status).toBe(422);
    await r.admin.send('post', r.path(`/reservations/${zoneOnly.id}/cancel`), {}, { headers: idempotency() });
  });

  it('PATCH with a stale version is 409 STALE_VERSION and changes nothing (acceptance 3)', async () => {
    const res = await r.admin.send(
      'patch',
      r.path(`/reservations/${made.id}`),
      { version: made.version + 5, patch: { time: '18:00', note: 'changed' } },
      { headers: idempotency() },
    );
    expect(res.status).toBe(409);
    expect(errorOf(res).code).toBe('STALE_VERSION');
    const now = Reservation.parse((await r.admin.send('get', r.path(`/reservations/${made.id}`))).body);
    expect(now).toEqual(made);
  });

  it('PATCH changes, raises the version, and a refused change leaves the reservation intact', async () => {
    const res = await r.admin.send(
      'patch',
      r.path(`/reservations/${made.id}`),
      { version: made.version, patch: { time: '17:45', note: 'Birthday', partySize: 3 } },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const changed = ReservationResult.parse(res.body).reservation;
    expect(changed).toMatchObject({ time: '17:45', note: 'Birthday', partySize: 3, version: made.version + 1 });
    const refused = await r.admin.send(
      'patch',
      r.path(`/reservations/${made.id}`),
      { version: changed.version, patch: { partySize: 6 } },
      { headers: idempotency() },
    );
    expect(refused.status).toBe(422);
    expect(Reservation.parse((await r.admin.send('get', r.path(`/reservations/${made.id}`))).body)).toEqual(changed);
    made = changed;
  });

  it('visit status: arrived, then seated', async () => {
    for (const visitStatus of ['arrived', 'seated'] as const) {
      const res = await r.admin.send(
        'post',
        r.path(`/reservations/${made.id}/visit`),
        { visitStatus },
        { headers: idempotency() },
      );
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(Reservation.parse(res.body).visitStatus).toBe(visitStatus);
    }
    const back = await r.admin.send(
      'post',
      r.path(`/reservations/${made.id}/visit`),
      { visitStatus: 'expected' },
      { headers: idempotency() },
    );
    expect(back.status).toBe(200);
    made = Reservation.parse(back.body);
  });

  it('cancelling twice is one cancellation with one audit record', async () => {
    for (let i = 0; i < 2; i += 1) {
      const res = await r.admin.send('post', r.path(`/reservations/${made.id}/cancel`), {}, { headers: idempotency() });
      expect(res.status).toBe(200);
      expect(Reservation.parse(res.body).bookingStatus).toBe('cancelled');
    }
    expect(
      await count("SELECT count(*) AS n FROM audit_event WHERE entity_id = $1 AND action = 'reservation.cancel'", [
        made.id,
      ]),
    ).toBe(1);
  });
});

describe('swapping tables (FEAT-024 P2, prototype wisselDoe)', () => {
  const day = '2026-10-15'; // Thursday, used by no other test
  const make = async (seat: string, partySize: number, date = day) =>
    ReservationResult.parse((await create({ date, seat: table(seat), time: '19:00', partySize })).body).reservation;
  const read = async (id: string) => Reservation.parse((await r.admin.send('get', r.path(`/reservations/${id}`))).body);
  const swap = (id: string, payload: Record<string, unknown>) =>
    r.admin.send('post', r.path(`/reservations/${id}/swap`), payload, { headers: idempotency() });

  it('moves each booking onto the other one’s table in one change, audited with the partner', async () => {
    const a = await make(r.k1.id, 2);
    const b = await make(r.k2.id, 4);
    const res = await swap(a.id, { version: a.version, otherId: b.id, otherVersion: b.version });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const result = SwapTablesResult.parse(res.body);
    expect(result.moved).toMatchObject({ id: a.id, seatId: r.k2.id, version: a.version + 1, time: '19:00' });
    expect(result.other).toMatchObject({ id: b.id, seatId: r.k1.id, version: b.version + 1 });
    expect((await read(a.id)).seatId).toBe(r.k2.id);
    expect((await read(b.id)).seatId).toBe(r.k1.id);
    const { rows } = await owner.query<{ after_json: { swappedWith?: string } }>(
      "SELECT after_json FROM audit_event WHERE entity_id = $1 AND action = 'reservation.update'",
      [a.id],
    );
    expect(rows.map((row) => row.after_json.swappedWith)).toContain(b.id);
  });

  it('a stale version or a swap the capacity refuses changes nothing', async () => {
    const a = await make(r.s1.id, 2, '2026-10-22');
    const b = await make(r.k1.id, 4, '2026-10-22');
    const stale = await swap(a.id, { version: a.version + 5, otherId: b.id, otherVersion: b.version });
    expect(stale.status).toBe(409);
    expect(errorOf(stale).code).toBe('STALE_VERSION');
    // Four guests do not fit at S1 (two seats): the whole swap is refused, A stays on S1.
    const refused = await swap(a.id, { version: a.version, otherId: b.id, otherVersion: b.version });
    expect([409, 422]).toContain(refused.status);
    expect(await read(a.id)).toMatchObject({ seatId: r.s1.id, version: a.version });
    expect(await read(b.id)).toMatchObject({ seatId: r.k1.id, version: b.version });
    // Itself is not a partner.
    expect((await swap(a.id, { version: a.version, otherId: a.id, otherVersion: a.version })).status).toBe(422);
  });
});

describe('Delete and Resend confirmation in the editor (FEAT-024 P5)', () => {
  const day = '2026-10-29'; // Thursday, used by no other test
  const make = async (seat: string, extra: Record<string, unknown> = {}) =>
    ReservationResult.parse((await create({ date: day, seat: table(seat), time: '19:00', ...extra })).body).reservation;
  const post = (id: string, action: string, payload: Record<string, unknown> = {}) =>
    r.admin.send('post', r.path(`/reservations/${id}/${action}`), payload, { headers: idempotency() });
  const listed = async () =>
    ReservationList.parse((await r.admin.send('get', r.path(`/reservations?businessDate=${day}`))).body).items.map(
      (x) => x.id,
    );

  it('Delete cancels a live reservation and hides it; the reservation and its history stay', async () => {
    const a = await make(r.k1.id, { guest: { name: 'Weg Wim', email: 'wim@example.test' } });
    expect(await listed()).toContain(a.id);
    const res = await post(a.id, 'delete', { version: a.version });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(Reservation.parse(res.body)).toMatchObject({ id: a.id, bookingStatus: 'cancelled', seatId: null });
    expect(await listed()).not.toContain(a.id);
    // Still readable by id, with the audit trail: cancelled, then hidden.
    expect((await r.admin.send('get', r.path(`/reservations/${a.id}`))).status).toBe(200);
    const { rows } = await owner.query<{ action: string }>(
      'SELECT action FROM audit_event WHERE entity_id = $1 ORDER BY occurred_at, id',
      [a.id],
    );
    expect(rows.map((row) => row.action)).toEqual(
      expect.arrayContaining(['reservation.create', 'reservation.cancel', 'reservation.hidden']),
    );
    // The guest is told as with Cancel.
    expect(
      await count("SELECT count(*) AS n FROM notification WHERE reservation_id = $1 AND template = 'cancellation'", [
        a.id,
      ]),
    ).toBe(1);
    // The table is free again.
    expect((await make(r.k1.id)).seatId).toBe(r.k1.id);
  });

  it('a stale version or a seated guest is refused; a cancelled reservation is only hidden', async () => {
    const a = await make(r.k2.id);
    const stale = await post(a.id, 'delete', { version: a.version + 3 });
    expect(stale.status).toBe(409);
    expect(errorOf(stale).code).toBe('STALE_VERSION');
    const seated = await r.admin.send(
      'post',
      r.path(`/reservations/${a.id}/visit`),
      {
        visitStatus: 'seated',
        version: a.version,
      },
      { headers: idempotency() },
    );
    expect(seated.status, JSON.stringify(seated.body)).toBe(200);
    const refused = await post(a.id, 'delete', {});
    expect(refused.status).toBe(409);
    expect(errorOf(refused).code).toBe('INVALID_TRANSITION');
    expect(await listed()).toContain(a.id);

    const b = await make(r.s1.id);
    expect((await post(b.id, 'cancel', { version: b.version })).status).toBe(200);
    expect(await listed()).toContain(b.id);
    const hidden = await post(b.id, 'delete', {});
    expect(hidden.status).toBe(200);
    expect(await listed()).not.toContain(b.id);
    expect(
      await count("SELECT count(*) AS n FROM notification WHERE reservation_id = $1 AND template = 'cancellation'", [
        b.id,
      ]),
    ).toBeLessThanOrEqual(1);
  });

  it('the reminder line: planned from the message log, with the days booked ahead and the threshold', async () => {
    const a = await make(r.s1.id, { time: '21:00', guest: { name: 'Herinner Hans', email: 'hans@example.test' } });
    const res = await r.admin.send('get', r.path(`/reservations/${a.id}/reminder`));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    // Booked "now" (the database's clock writes created_at): the days from that local date to 29 October.
    const bookedOn = new Intl.DateTimeFormat('en-CA', { timeZone: a.timeZone }).format(new Date(a.createdAt));
    const ahead = Math.round((Date.parse(day) - Date.parse(bookedOn)) / 86_400_000);
    const reminder = ReservationReminder.parse(res.body);
    expect(reminder).toMatchObject({ daysAhead: ahead, enabled: true, minDays: 2 });
    // The message log decides: planned exactly when the planner queued one.
    const queued = await count(
      "SELECT count(*) AS n FROM notification WHERE reservation_id = $1 AND template = 'reminder' AND channel = 'email' AND status IN ('queued', 'sent')",
      [a.id],
    );
    expect(reminder.planned).toBe(queued > 0);
    const none = await make(r.s2.id, { time: '21:00' });
    expect(
      ReservationReminder.parse((await r.admin.send('get', r.path(`/reservations/${none.id}/reminder`))).body),
    ).toMatchObject({ planned: false, daysAhead: ahead });
    expect(
      (await r.admin.send('get', r.path('/reservations/0192f0a0-0000-7000-8000-00000000dead/reminder'))).status,
    ).toBe(404);
  });

  it('Resend confirmation queues the confirmation once more, audited; not without a contact or when not live', async () => {
    const a = await make(r.s2.id, { guest: { name: 'Bevestig Bea', email: 'bea@example.test' } });
    const before = await count(
      "SELECT count(*) AS n FROM notification WHERE reservation_id = $1 AND template = 'confirmation'",
      [a.id],
    );
    const res = await post(a.id, 'resend-confirmation');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(
      await count("SELECT count(*) AS n FROM notification WHERE reservation_id = $1 AND template = 'confirmation'", [
        a.id,
      ]),
    ).toBe(before + 1);
    expect(
      await count(
        "SELECT count(*) AS n FROM audit_event WHERE entity_id = $1 AND action = 'reservation.confirmation_resent'",
        [a.id],
      ),
    ).toBe(1);

    const anonymous = await make(r.k1.id, { time: '21:00' });
    const none = await post(anonymous.id, 'resend-confirmation');
    expect(none.status).toBe(422);
    expect((await post(a.id, 'cancel', {})).status).toBe(200);
    expect((await post(a.id, 'resend-confirmation')).status).toBe(409);
  });
});

describe('agreements and benefits on a reservation (FEAT-024 P5 part 3)', () => {
  const day = '2026-11-05'; // Thursday, used by no other test
  const make = async (seat: string, partySize = 2) =>
    ReservationResult.parse((await create({ date: day, seat: table(seat), time: '19:00', partySize })).body)
      .reservation;
  const path = (id: string, rest = '') => r.path(`/reservations/${id}/agreements${rest}`);
  const add = (id: string, payload: Record<string, unknown>) =>
    r.admin.send('post', path(id), payload, { headers: idempotency() });
  const list = async (id: string) => ReservationAgreementList.parse((await r.admin.send('get', path(id))).body).items;

  it('adds a free product per person, a discount and another agreement; totals follow the party', async () => {
    const res = await make(r.k1.id, 4);
    const product = await add(res.id, { kind: 'product', productGroup: 'desserts', quantity: 1, per: 'person' });
    expect(product.status, JSON.stringify(product.body)).toBe(201);
    expect(ReservationAgreement.parse(product.body)).toMatchObject({ kind: 'product', total: 4, used: 0 });
    const discount = await add(res.id, {
      kind: 'discount',
      discountKind: 'pct_bill',
      value: 10,
      conditions: 'Niet met andere acties',
    });
    expect(ReservationAgreement.parse(discount.body)).toMatchObject({
      total: 1,
      value: 10,
      conditions: 'Niet met andere acties',
    });
    const other = await add(res.id, { kind: 'other', text: 'Eigen taart' });
    expect(ReservationAgreement.parse(other.body)).toMatchObject({ total: 0, text: 'Eigen taart' });
    expect((await list(res.id)).map((a) => a.kind)).toEqual(['product', 'discount', 'other']);
    // The reservation's own version is untouched (the editor keeps saving with it).
    expect(Reservation.parse((await r.admin.send('get', r.path(`/reservations/${res.id}`))).body).version).toBe(
      res.version,
    );
    // Free text stays out of the audit trail.
    const { rows } = await owner.query<{ after_json: Record<string, unknown> }>(
      "SELECT after_json FROM audit_event WHERE entity_id = $1 AND action = 'reservation.agreement_added'",
      [res.id],
    );
    expect(rows).toHaveLength(3);
    expect(JSON.stringify(rows)).not.toContain('taart');
  });

  it('refuses invalid agreements and a cancelled reservation', async () => {
    const res = await make(r.k2.id);
    expect((await add(res.id, { kind: 'discount', discountKind: 'pct_bill', value: 150 })).status).toBe(422);
    expect((await add(res.id, { kind: 'discount', discountKind: 'pct_group', value: 10 })).status).toBe(422);
    expect((await add(res.id, { kind: 'product', productGroup: 'cigars', quantity: 1, per: 'person' })).status).toBe(
      422,
    );
    expect((await add(res.id, { kind: 'other', text: '' })).status).toBe(422);
    expect(
      (await r.admin.send('post', r.path(`/reservations/${res.id}/cancel`), {}, { headers: idempotency() })).status,
    ).toBe(200);
    const refused = await add(res.id, { kind: 'other', text: 'Raamtafel' });
    expect(refused.status).toBe(409);
    expect(errorOf(refused).code).toBe('RESERVATION_NOT_LIVE');
  });

  it('use registers everything open once; a used agreement cannot be removed; an unused one can', async () => {
    const res = await make(r.s1.id, 2);
    const a = ReservationAgreement.parse(
      (await add(res.id, { kind: 'product', productGroup: 'welcome', productName: 'Cava', quantity: 1, per: 'person' }))
        .body,
    );
    const stale = await r.admin.send(
      'post',
      path(res.id, `/${a.id}/use`),
      { version: a.version + 1 },
      { headers: idempotency() },
    );
    expect(stale.status).toBe(409);
    expect(errorOf(stale).code).toBe('STALE_VERSION');
    const used = await r.admin.send(
      'post',
      path(res.id, `/${a.id}/use`),
      { version: a.version },
      { headers: idempotency() },
    );
    expect(used.status, JSON.stringify(used.body)).toBe(200);
    const after = ReservationAgreement.parse(used.body);
    expect(after).toMatchObject({ used: 2, total: 2, version: a.version + 1 });
    expect(after.usedAt).not.toBeNull();
    const again = await r.admin.send(
      'post',
      path(res.id, `/${a.id}/use`),
      { version: after.version },
      { headers: idempotency() },
    );
    expect(errorOf(again).code).toBe('AGREEMENT_USED');
    const keep = await r.admin.send(
      'post',
      path(res.id, `/${a.id}/remove`),
      { version: after.version },
      { headers: idempotency() },
    );
    expect(errorOf(keep).code).toBe('AGREEMENT_USED');
    const b = ReservationAgreement.parse((await add(res.id, { kind: 'other', text: 'Raamtafel' })).body);
    const removed = await r.admin.send(
      'post',
      path(res.id, `/${b.id}/remove`),
      { version: b.version },
      { headers: idempotency() },
    );
    expect(removed.status).toBe(204);
    expect((await list(res.id)).map((x) => x.id)).toEqual([a.id]);
    // Kept as removed, never deleted.
    expect(
      await count('SELECT count(*) AS n FROM reservation_agreement WHERE id = $1 AND removed_at IS NOT NULL', [b.id]),
    ).toBe(1);
  });

  it('floor staff may register the use but not add; another organisation sees nothing', async () => {
    const res = await make(r.s2.id);
    const a = ReservationAgreement.parse(
      (await add(res.id, { kind: 'discount', discountKind: 'eur_bill', value: 25 })).body,
    );
    const user = await createStaff(app);
    await grant(app, user.id, r.scope, 'floor_staff');
    const floor = await signIn(app, user.email);
    expect(
      (await floor.send('post', path(res.id), { kind: 'other', text: 'x' }, { headers: idempotency() })).status,
    ).toBe(403);
    expect(
      (await floor.send('post', path(res.id, `/${a.id}/use`), { version: a.version }, { headers: idempotency() }))
        .status,
    ).toBe(200);
    const other = await restaurant(app, 'res-api-agreements');
    expect((await other.admin.send('get', other.path(`/reservations/${res.id}/agreements`))).status).toBe(404);
  });
});

describe('the day summary of the Week and Month views (FEAT-024 P3)', () => {
  it('counts live bookings and guests per day and service, with the peak against the seats', async () => {
    const day = '2026-10-08'; // Thursday, used by no other test
    await create({ date: day, seat: table(r.k1.id), time: '19:00', partySize: 2 });
    await create({ date: day, seat: table(r.k2.id), time: '19:30', partySize: 4 });
    const gone = ReservationResult.parse(
      (await create({ date: day, seat: table(r.s1.id), time: '19:00', partySize: 2 })).body,
    ).reservation;
    await r.admin.send('post', r.path(`/reservations/${gone.id}/cancel`), {}, { headers: idempotency() });
    const res = await r.admin.send('get', r.path('/day-summary?from=2026-10-05&to=2026-10-11'));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const list = DaySummaryList.parse(res.body);
    expect(list.items.map((d) => d.businessDate)).toEqual([
      '2026-10-05',
      '2026-10-06',
      '2026-10-07',
      '2026-10-08',
      '2026-10-09',
      '2026-10-10',
      '2026-10-11',
    ]);
    const thursday = list.items[3]!;
    // The cancelled booking does not count; dinner runs every day.
    expect(thursday).toMatchObject({ open: true, reservations: 2, guests: 6, notice: null });
    expect(thursday.services).toEqual([{ name: expect.any(String), reservations: 2, guests: 6 }]);
    // 6 guests at once against K1, K2, S1 and S2 (12 seats).
    expect(thursday.peakPct).toBe(50);
    expect(list.items[0]).toMatchObject({ open: true, reservations: 0, guests: 0, peakPct: 0 });
    // At most six weeks; from after to is refused.
    expect((await r.admin.send('get', r.path('/day-summary?from=2026-10-01&to=2026-11-30'))).status).toBe(422);
    expect((await r.admin.send('get', r.path('/day-summary?from=2026-10-09&to=2026-10-08'))).status).toBe(422);
  });
});

describe('permissions and scope are the API’s (acceptance 7)', () => {
  it('floor staff may set the visit status, not create; out of scope is 404', async () => {
    const made = ReservationResult.parse((await create({ seat: table(r.k2.id), time: '20:00' })).body).reservation;
    const user = await createStaff(app);
    await grant(app, user.id, r.scope, 'floor_staff');
    const floor = await signIn(app, user.email);
    const refused = await floor.send('post', r.path('/reservations'), body({ time: '21:00' }), {
      headers: idempotency(),
    });
    expect(refused.status).toBe(403);
    const visit = await floor.send(
      'post',
      r.path(`/reservations/${made.id}/visit`),
      { visitStatus: 'arrived' },
      { headers: idempotency() },
    );
    expect(visit.status).toBe(200);
    const other = await restaurant(app, 'res-api-b');
    const foreign = await other.admin.send('get', other.path(`/reservations/${made.id}`));
    expect(foreign.status).toBe(404);
    const elsewhere = await r.admin.send(
      'get',
      `/orgs/${other.scope.organisationId}/locations/${other.scope.locationId}/reservations/${made.id}`,
    );
    expect(elsewhere.status).toBe(404);
  });
});

describe('guest merge re-points reservations (register DR-64)', () => {
  it('the merged guest’s reservations follow the survivor; the undo moves exactly those back', async () => {
    const a = ReservationResult.parse(
      (await create({ seat: table(r.s1.id), time: '21:30', guest: { name: 'Fien', email: 'fien@example.nl' } })).body,
    ).reservation;
    const b = ReservationResult.parse(
      (await create({ seat: table(r.s2.id), time: '21:30', guest: { name: 'Fien B', email: 'fien.b@example.nl' } }))
        .body,
    ).reservation;
    const guest = async (id: string) =>
      (await r.admin.send('get', `/orgs/${r.scope.organisationId}/guests/${id}`)).body as { version: number };
    const merged = await r.admin.send(
      'post',
      `/orgs/${r.scope.organisationId}/guests/${a.guestId}/merge`,
      {
        sourceGuestId: b.guestId,
        version: (await guest(a.guestId!)).version,
        sourceVersion: (await guest(b.guestId!)).version,
        reason: 'same person',
      },
      { headers: idempotency() },
    );
    expect(merged.status, JSON.stringify(merged.body)).toBe(200);
    const moved = Reservation.parse((await r.admin.send('get', r.path(`/reservations/${b.id}`))).body);
    expect(moved.guestId).toBe(a.guestId);
    expect(moved.version).toBe(b.version + 1);
    const undo = await r.admin.send(
      'post',
      `/orgs/${r.scope.organisationId}/guest-merges/${(merged.body as { mergeId: string }).mergeId}/undo`,
      { reason: 'not the same person' },
      { headers: idempotency() },
    );
    expect(undo.status, JSON.stringify(undo.body)).toBe(200);
    const back = Reservation.parse((await r.admin.send('get', r.path(`/reservations/${b.id}`))).body);
    expect(back.guestId).toBe(b.guestId);
    const stayed = Reservation.parse((await r.admin.send('get', r.path(`/reservations/${a.id}`))).body);
    expect(stayed.guestId).toBe(a.guestId);
  });
});

describe('the autumn clock change through the API (ADR 0016; human review #2)', () => {
  // Sunday 25 October 2026: at 03:00 CEST the clocks go back to 02:00 CET, so
  // 02:30 happens twice — first at 00:30Z (UTC+2), then at 01:30Z (UTC+1).
  const NIGHT = '2026-10-25';

  beforeAll(async () => {
    const night = await r.admin.send(
      'post',
      r.path('/services'),
      { weekday: 7, name: 'Nacht', startTime: '01:00', endTime: '04:00' },
      { headers: idempotency() },
    );
    expect(night.status, JSON.stringify(night.body)).toBe(201);
  });

  it('02:30 without an occurrence is refused with both readings; nothing is written', async () => {
    const res = await create({ date: NIGHT, time: '02:30', seat: table(r.k2.id) });
    expect(res.status).toBe(422);
    const error = errorOf(res);
    expect(error.code).toBe('ambiguous-local-time');
    expect(res.body.error.options).toEqual([
      { occurrence: 'first', at: '2026-10-25T00:30:00.000Z', offsetMinutes: 120 },
      { occurrence: 'second', at: '2026-10-25T01:30:00.000Z', offsetMinutes: 60 },
    ]);
    expect(
      await count('SELECT count(*) AS n FROM reservation WHERE location_id = $1 AND business_date = $2', [
        r.scope.locationId,
        NIGHT,
      ]),
    ).toBe(0);
  });

  it('the second 02:30 is booked at 01:30Z, read back with that instant, and occupies the real hours', async () => {
    const second = await create({ date: NIGHT, time: '02:30', occurrence: 'second', seat: table(r.k2.id) });
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    const booked = ReservationResult.parse(second.body).reservation;
    expect(booked).toMatchObject({
      date: NIGHT,
      time: '02:30',
      startAt: '2026-10-25T01:30:00.000Z',
      businessDate: NIGHT,
    });
    const { rows } = await owner.query<{ start_at: Date }>('SELECT start_at FROM reservation WHERE id = $1', [
      booked.id,
    ]);
    expect(rows[0]!.start_at.toISOString()).toBe('2026-10-25T01:30:00.000Z');
    const read = Reservation.parse((await r.admin.send('get', r.path(`/reservations/${booked.id}`))).body);
    // The response names the occurrence by its instant: startAt is the second reading.
    expect(read).toMatchObject({ time: '02:30', startAt: '2026-10-25T01:30:00.000Z' });

    // The first 02:30 is a real hour earlier: its 90-minute stay (00:30–02:00Z)
    // overlaps 01:30Z on the same table, so it is refused there.
    const first = await create({ date: NIGHT, time: '02:30', occurrence: 'first', seat: table(r.k2.id) });
    expect(first.status).toBe(409);
    expect(errorOf(first).details).toContainEqual(expect.objectContaining({ code: 'overlap' }));
    // On another table the first occurrence books at 00:30Z.
    const elsewhere = await create({ date: NIGHT, time: '02:30', occurrence: 'first', seat: table(r.k1.id) });
    expect(elsewhere.status, JSON.stringify(elsewhere.body)).toBe(201);
    expect(ReservationResult.parse(elsewhere.body).reservation).toMatchObject({
      time: '02:30',
      startAt: '2026-10-25T00:30:00.000Z',
    });
  });
});
