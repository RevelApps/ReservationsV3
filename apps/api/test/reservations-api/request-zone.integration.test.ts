import type { INestApplication } from '@nestjs/common';
import { PublicReservationResult, ReservationResult, Zone } from '@guestit/contracts';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// DR-191 (B): a request-only zone, against the real api and database. The
// restaurant (capacity-setup.ts): dinner every day 17:00–22:00, zone Kamer
// (K1, K2: 4 seats, instant) and zone Serre (S1, S2: 2 seats, S1+S2: 4),
// which these tests make a request zone — the private room of DR-191.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-20T10:00:00.000Z'));
const SLUG = 'pub-req-zone';
const WED = '2026-09-23';
let ips = 0;
let seq = 0;

const server = () => request(app.getHttpServer());
const ip = () => `198.51.100.${(ips += 1)}`;

const slots = async (date: string, pax: number) => {
  const res = await server()
    .get(`/public/book/${SLUG}/availability?date=${date}&pax=${pax}`)
    .set('X-Forwarded-For', ip());
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.slots as { time: string; route: 'book' | 'request' }[];
};
const routeAt = async (date: string, pax: number, time: string) =>
  (await slots(date, pax)).find((slot) => slot.time === time)?.route ?? null;

async function bookOnline(time: string, partySize: number, date = WED, extra: object = {}) {
  const res = await server()
    .post(`/public/book/${SLUG}/reservations`)
    .set('X-Forwarded-For', ip())
    .set(idempotency())
    .send({
      ...extra,
      date,
      time,
      partySize,
      language: 'nl',
      guest: { name: `Gast ${(seq += 1)}`, email: `gast${seq}@example.nl`, phone: '+31 6 1234 5678' },
    });
  return res;
}

const staffBook = (time: string, partySize: number, seat: object, date = WED) =>
  r.admin.send(
    'post',
    r.path('/reservations'),
    { date, time, partySize, channel: 'counter', seat, guest: { name: 'Gast Balie' }, language: 'nl' },
    { headers: idempotency() },
  );

async function reservationRow(id: string) {
  const { rows } = await owner.query<{ status: string; zone: string; tables: number }>(
    `SELECT r.booking_status AS status, r.zone_id AS zone,
            (SELECT count(*)::int FROM table_assignment a WHERE a.reservation_id = r.id AND a.active) AS tables
       FROM reservation r WHERE r.id = $1`,
    [id],
  );
  return rows[0]!;
}

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'req-zone');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  delete process.env.TRUST_PROXY;
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('DR-191 (B): a request-only zone', () => {
  it('a zone books at once by default; switching it to request is saved and audited', async () => {
    expect(r.serre.bookingMode).toBe('instant');
    const res = await r.admin.send(
      'put',
      r.path(`/zones/${r.serre.id}`),
      {
        name: r.serre.name,
        sortOrder: r.serre.sortOrder,
        bookingMode: 'request',
        archived: false,
        version: r.serre.version,
      },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const zone = Zone.parse(res.body);
    expect(zone.bookingMode).toBe('request');
    // A later full save without the field keeps the mode.
    const again = await r.admin.send(
      'put',
      r.path(`/zones/${r.serre.id}`),
      { name: 'Serre', sortOrder: zone.sortOrder, archived: false, version: zone.version },
      { headers: idempotency() },
    );
    expect(Zone.parse(again.body).bookingMode).toBe('request');
    const { rows } = await owner.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM audit_event WHERE entity_id = $1 AND after_json->>'bookingMode' = 'request'`,
      [r.serre.id],
    );
    expect(rows[0]!.n).toBeGreaterThanOrEqual(1);
  });

  it('online, a free table in the request zone is never offered to book at once, and never revealed', async () => {
    // Kamer is free: 19:00 books at once there.
    expect(await routeAt(WED, 4, '19:00')).toBe('book');
    // Kamer full at 19:00 (staff): the only zone left is the request zone, so the guest sees "request".
    expect((await staffBook('19:00', 4, { type: 'table', id: r.k1.id })).status).toBe(201);
    expect((await staffBook('19:00', 4, { type: 'table', id: r.k2.id })).status).toBe(201);
    expect(await routeAt(WED, 4, '19:00')).toBe('request');
    // A hold never takes a table in the request zone.
    const hold = await server()
      .post(`/public/book/${SLUG}/holds`)
      .set('X-Forwarded-For', ip())
      .set(idempotency())
      .send({ date: WED, time: '19:00', partySize: 4 });
    expect([409, 422]).toContain(hold.status);
  });

  it('two online bookings for the same slot both arrive as requests without a table; neither pushes the other out', async () => {
    const first = await bookOnline('19:00', 4);
    const second = await bookOnline('19:00', 4);
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    const a = PublicReservationResult.parse(first.body).reservation;
    const b = PublicReservationResult.parse(second.body).reservation;
    expect([a.bookingStatus, b.bookingStatus]).toEqual(['request', 'request']);
    expect(await reservationRow(a.id)).toEqual({ status: 'request', zone: r.serre.id, tables: 0 });
    expect(await reservationRow(b.id)).toEqual({ status: 'request', zone: r.serre.id, tables: 0 });
    // The page still says "request" only: what the requests hold is never shown.
    expect(await routeAt(WED, 4, '19:00')).toBe('request');

    // Staff confirm the first onto S1+S2; confirming the second onto the same combination is refused.
    const ok = await r.admin.send(
      'post',
      r.path(`/reservations/${a.id}/confirm`),
      { seat: { type: 'combination', id: r.duo.id } },
      { headers: idempotency() },
    );
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ReservationResult.parse(ok.body).reservation).toMatchObject({
      bookingStatus: 'confirmed',
      seatId: r.duo.id,
    });
    const clash = await r.admin.send(
      'post',
      r.path(`/reservations/${b.id}/confirm`),
      { seat: { type: 'combination', id: r.duo.id } },
      { headers: idempotency() },
    );
    expect([409, 422]).toContain(clash.status);
    expect(JSON.stringify(clash.body.error.details)).toContain('overlap');
    expect(await reservationRow(b.id)).toEqual({ status: 'request', zone: r.serre.id, tables: 0 });
  });

  it('a staff booking in the request zone is confirmed at once: staff are the approver', async () => {
    const res = await staffBook('21:00', 4, { type: 'combination', id: r.duo.id });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(ReservationResult.parse(res.body).reservation.bookingStatus).toBe('confirmed');
  });

  it('whatever the group-request switch, and only when no instant zone can take the party', async () => {
    await owner.query(
      `INSERT INTO location_reservation_settings (organisation_id, location_id, group_requests_enabled)
       VALUES ($1, $2, false)
       ON CONFLICT (location_id) DO UPDATE SET group_requests_enabled = false`,
      [r.scope.organisationId, r.scope.locationId],
    );
    // With requests switched off, the request zone still takes a request at 19:00 (Kamer is full).
    const asked = await bookOnline('19:00', 4);
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    expect(PublicReservationResult.parse(asked.body).reservation.bookingStatus).toBe('request');
    // 21:30: Kamer is free again, so the guest books at once there.
    const instant = await bookOnline('21:30', 2);
    expect(instant.status, JSON.stringify(instant.body)).toBe(201);
    expect(PublicReservationResult.parse(instant.body).reservation.bookingStatus).toBe('confirmed');
    expect((await reservationRow(PublicReservationResult.parse(instant.body).reservation.id)).zone).toBe(r.kamer.id);
  });

  it('a public hold answers the same whether the table in the request zone is free or taken (no leak)', async () => {
    const THU = '2026-09-24';
    const hold = () =>
      server()
        .post(`/public/book/${SLUG}/holds`)
        .set('X-Forwarded-For', ip())
        .set(idempotency())
        .send({ date: THU, time: '18:00', partySize: 4 });
    const comparable = (res: request.Response) => ({
      status: res.status,
      code: res.body.error?.code,
      type: res.body.error?.type,
      message: res.body.error?.message,
      details: res.body.error?.details,
    });
    // Kamer not online: only the request zone could take the party.
    await owner.query('UPDATE zone SET online_bookable = false WHERE id = $1', [r.kamer.id]);
    try {
      const free = await hold();
      expect(free.status, JSON.stringify(free.body)).toBe(422);
      // Staff book the request zone's only table for four at that time.
      expect((await staffBook('18:00', 4, { type: 'combination', id: r.duo.id }, THU)).status).toBe(201);
      const taken = await hold();
      expect(comparable(taken)).toEqual(comparable(free));
    } finally {
      await owner.query('UPDATE zone SET online_bookable = true WHERE id = $1', [r.kamer.id]);
    }
  });

  it('a hold taken before staff switch its zone to request completes as a request without a table', async () => {
    const SAT = '2026-09-26';
    // Kamer not online and Serre instant: the guest's hold takes the Serre table for four.
    await owner.query('UPDATE zone SET online_bookable = false WHERE id = $1', [r.kamer.id]);
    await owner.query(`UPDATE zone SET booking_mode = 'instant' WHERE id = $1`, [r.serre.id]);
    try {
      const hold = await server()
        .post(`/public/book/${SLUG}/holds`)
        .set('X-Forwarded-For', ip())
        .set(idempotency())
        .send({ date: SAT, time: '19:00', partySize: 4 });
      expect(hold.status, JSON.stringify(hold.body)).toBe(201);
      // Staff switch the zone to request while the guest fills in the form.
      await owner.query(`UPDATE zone SET booking_mode = 'request' WHERE id = $1`, [r.serre.id]);
      const done = await bookOnline('19:00', 4, SAT, { holdId: hold.body.id });
      expect(done.status, JSON.stringify(done.body)).toBe(201);
      const created = PublicReservationResult.parse(done.body).reservation;
      expect(created.bookingStatus).toBe('request');
      expect(await reservationRow(created.id)).toEqual({ status: 'request', zone: r.serre.id, tables: 0 });
    } finally {
      await owner.query(`UPDATE zone SET booking_mode = 'request' WHERE id = $1`, [r.serre.id]);
      await owner.query('UPDATE zone SET online_bookable = true WHERE id = $1', [r.kamer.id]);
    }
  });

  it('request mode is for guests only: a staff booking on the online channel with auto-seat is confirmed', async () => {
    const FRI = '2026-09-25';
    // Kamer full at 19:00: only the request zone can take a party of four.
    expect((await staffBook('19:00', 4, { type: 'table', id: r.k1.id }, FRI)).status).toBe(201);
    expect((await staffBook('19:00', 4, { type: 'table', id: r.k2.id }, FRI)).status).toBe(201);

    // Staff on the online channel, server's choice: confirmed at once on the request zone's table.
    const staff = await r.admin.send(
      'post',
      r.path('/reservations'),
      {
        date: FRI,
        time: '19:00',
        partySize: 4,
        channel: 'online',
        seat: { type: 'auto' },
        guest: { name: 'Gast Telefoon' },
        language: 'nl',
      },
      { headers: idempotency() },
    );
    expect(staff.status, JSON.stringify(staff.body)).toBe(201);
    const booked = ReservationResult.parse(staff.body).reservation;
    expect(booked).toMatchObject({ bookingStatus: 'confirmed', seatId: r.duo.id });
    const row = await reservationRow(booked.id);
    expect(row).toMatchObject({ status: 'confirmed', zone: r.serre.id });
    expect(row.tables).toBeGreaterThan(0);

    // The guest, same channel and slot: a request in the request zone, without a table.
    const guest = await bookOnline('19:00', 4, FRI);
    expect(guest.status, JSON.stringify(guest.body)).toBe(201);
    const asked = PublicReservationResult.parse(guest.body).reservation;
    expect(asked.bookingStatus).toBe('request');
    expect(await reservationRow(asked.id)).toEqual({ status: 'request', zone: r.serre.id, tables: 0 });
  });

  /**
   * Review rounds 3 and 4: a guest's booking (no hold) that has read the floor and waits for the evening's capacity
   * lock — held by this test's own connection, checked with pg_blocking_pids — while `change` runs.
   */
  async function whileWaitingForTheLock(date: string, time: string, partySize: number, change: () => Promise<void>) {
    const blocker = new Client({ connectionString: tdb.migrationUrl });
    await blocker.connect();
    try {
      await blocker.query('BEGIN');
      const held = await blocker.query('SELECT 1 FROM capacity_lock WHERE location_id = $1 FOR UPDATE', [
        r.scope.locationId,
      ]);
      expect(held.rowCount).toBeGreaterThan(0);
      const pid = (await blocker.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]!.pid;
      const pending = bookOnline(time, partySize, date);
      const blockedByUs = async () =>
        (
          await owner.query<{ n: number }>(
            'SELECT count(*)::int AS n FROM pg_stat_activity WHERE $1::int = ANY(pg_blocking_pids(pid))',
            [pid],
          )
        ).rows[0]!.n;
      for (let i = 0; i < 100 && (await blockedByUs()) === 0; i += 1) {
        await new Promise((done) => setTimeout(done, 100));
      }
      // Exactly the guest's transaction waits, and it waits for this blocker.
      expect(await blockedByUs()).toBe(1);
      await change();
      await blocker.query('COMMIT');
      return await pending;
    } finally {
      await blocker.query('ROLLBACK').catch(() => undefined);
      await blocker.end();
    }
  }

  it('a zone switched to request while a booking waits for the lock: the booking becomes a request (review round 3)', async () => {
    const SUN = '2026-09-27';
    // Kamer not online and Serre instant: a guest's booking for four would take the Serre table at once.
    await owner.query('UPDATE zone SET online_bookable = false WHERE id = $1', [r.kamer.id]);
    await owner.query(`UPDATE zone SET booking_mode = 'instant' WHERE id = $1`, [r.serre.id]);
    try {
      // A first booking that evening (staff, in Kamer) creates its capacity lock row.
      const first = await staffBook('17:00', 2, { type: 'table', id: r.k1.id }, SUN);
      expect(first.status, JSON.stringify(first.body)).toBe(201);
      // Meanwhile staff switch Serre to request.
      const done = await whileWaitingForTheLock(SUN, '19:00', 4, async () => {
        await owner.query(`UPDATE zone SET booking_mode = 'request' WHERE id = $1`, [r.serre.id]);
      });
      expect(done.status, JSON.stringify(done.body)).toBe(201);
      const created = PublicReservationResult.parse(done.body).reservation;
      expect(created.bookingStatus).toBe('request');
      expect(await reservationRow(created.id)).toEqual({ status: 'request', zone: r.serre.id, tables: 0 });
    } finally {
      await owner.query(`UPDATE zone SET booking_mode = 'request' WHERE id = $1`, [r.serre.id]);
      await owner.query('UPDATE zone SET online_bookable = true WHERE id = $1', [r.kamer.id]);
    }
  });

  it('a zone taken offline while a booking waits for the lock: nothing is booked in it (review round 4)', async () => {
    // An evening of its own (nothing else booked, so no zone is full), Serre the only online zone (instant).
    const MON = '2026-09-28';
    await owner.query('UPDATE zone SET online_bookable = false WHERE id = $1', [r.kamer.id]);
    await owner.query(`UPDATE zone SET booking_mode = 'instant' WHERE id = $1`, [r.serre.id]);
    const count = async () =>
      (
        await owner.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM reservation WHERE location_id = $1 AND channel = 'online'`,
          [r.scope.locationId],
        )
      ).rows[0]!.n;
    try {
      // A staff booking that evening (in Kamer) makes sure its capacity lock row exists, also when run alone.
      const first = await staffBook('17:30', 2, { type: 'table', id: r.k2.id }, MON);
      expect(first.status, JSON.stringify(first.body)).toBe(201);
      const before = await count();
      // Meanwhile staff take Serre offline: no zone takes guests online any more.
      const done = await whileWaitingForTheLock(MON, '20:30', 4, async () => {
        await owner.query('UPDATE zone SET online_bookable = false WHERE id = $1', [r.serre.id]);
      });
      expect([409, 422], JSON.stringify(done.body)).toContain(done.status);
      expect(await count()).toBe(before);
    } finally {
      await owner.query(`UPDATE zone SET booking_mode = 'request', online_bookable = true WHERE id = $1`, [r.serre.id]);
      await owner.query('UPDATE zone SET online_bookable = true WHERE id = $1', [r.kamer.id]);
    }
  });
});
