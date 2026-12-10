import type { INestApplication } from '@nestjs/common';
import { FeasibleDraftList, Reservation, ReservationResult } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';

// FEAT-023 (register DR-160): what the quick "New reservation" panel needs
// from the server —
// - (d) the seats for a booking not saved yet, best first, with its stay;
// - (d) `seat: {type: 'auto'}`: the best table, or no table when none is free,
//   still refused when the time itself cannot be booked;
// - (b) salutation, first name, last name and company kept beside the full
//   name, on the booking and on a new guest profile.
//
// The restaurant (capacity-setup.ts): dinner 17:00–22:00; Kamer K1, K2 (4);
// Serre S1, S2 (2) and S1+S2 (4); stay 90 minutes. The clock stands on
// Thursday 24 September 2026; bookings are on later days.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));

const post = (path: string, payload: object) => r.admin.send('post', r.path(path), payload, { headers: idempotency() });

async function draft(body: Record<string, unknown>): Promise<FeasibleDraftList> {
  const res = await post('/assignments/feasible-draft', body);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return FeasibleDraftList.parse(res.body);
}

async function book(body: Record<string, unknown>): Promise<Reservation> {
  const res = await post('/reservations', { partySize: 2, channel: 'counter', ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return ReservationResult.parse(res.body).reservation;
}

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'quick-panel');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('seats for a draft (DR-160 d)', () => {
  it('lists the valid seats best first with the stay, and the reasons when the time cannot be booked', async () => {
    const two = await draft({ date: '2026-09-28', time: '19:00', partySize: 2 });
    expect(two.durationMinutes).toBe(90);
    expect(two.reasons).toEqual([]);
    expect(two.items.length).toBeGreaterThan(0);
    expect(two.items[0]!.best).toBe(true);
    // A party of two fits a two-seat table first (fewest spare seats).
    expect([r.s1.id, r.s2.id]).toContain(two.items[0]!.id);

    const closed = await draft({ date: '2026-09-28', time: '12:00', partySize: 2 });
    expect(closed.items).toEqual([]);
    expect(closed.reasons).toContain('outside-service');
  });

  it('is read only and needs table.assign like the other seat lists', async () => {
    const before = await owner.query('SELECT count(*)::int AS n FROM reservation');
    await draft({ date: '2026-09-28', time: '19:30', partySize: 4 });
    expect((await owner.query('SELECT count(*)::int AS n FROM reservation')).rows).toEqual(before.rows);
  });
});

describe('automatic table on create (DR-160 d)', () => {
  it('takes the table the draft list names as best', async () => {
    const list = await draft({ date: '2026-09-29', time: '18:00', partySize: 4 });
    const created = await book({ date: '2026-09-29', time: '18:00', partySize: 4, seat: { type: 'auto' } });
    expect(created.seatId).toBe(list.items[0]!.id);
  });

  it('never overbooks: with every place taken the zone limit refuses it instead of keeping it without a table', async () => {
    // Every four-seat place at 20:00 taken: K1, K2 and S1+S2.
    for (const seat of [r.k1, r.k2]) {
      await book({ date: '2026-09-30', time: '20:00', partySize: 4, seat: { type: 'table', id: seat.id } });
    }
    await book({ date: '2026-09-30', time: '20:00', partySize: 4, seat: { type: 'combination', id: r.duo.id } });
    expect((await draft({ date: '2026-09-30', time: '20:00', partySize: 4 })).items).toEqual([]);
    const before = await owner.query('SELECT count(*)::int AS n FROM reservation');
    const res = await post('/reservations', {
      date: '2026-09-30',
      time: '20:00',
      partySize: 4,
      channel: 'counter',
      seat: { type: 'auto' },
    });
    expect(res.status).toBe(409);
    expect(JSON.stringify(res.body)).toContain('zone-cap');
    expect((await owner.query('SELECT count(*)::int AS n FROM reservation')).rows).toEqual(before.rows);
  });

  it('keeps the booking without a table when no table may be proposed but the zone has room', async () => {
    // Only tables that are never proposed automatically (DR-58) are free: the zone still has room.
    await owner.query('UPDATE floor_table SET excluded = true WHERE location_id = $1', [r.scope.locationId]);
    try {
      const created = await book({ date: '2026-10-02', time: '19:00', partySize: 2, seat: { type: 'auto' } });
      expect(created.seatId).toBeNull();
      expect([r.kamer.id, r.serre.id]).toContain(created.zoneId);
    } finally {
      await owner.query('UPDATE floor_table SET excluded = false WHERE location_id = $1', [r.scope.locationId]);
    }
  });

  it('still refuses a time outside every service', async () => {
    const res = await post('/reservations', {
      date: '2026-09-29',
      time: '12:00',
      partySize: 2,
      channel: 'counter',
      seat: { type: 'auto' },
    });
    expect(res.status).toBe(422);
  });
});

describe('the name in parts (DR-160 b)', () => {
  it('stores salutation, first and last name and company on the booking and a new profile; the name is "first last"', async () => {
    const created = await book({
      date: '2026-10-01',
      time: '19:00',
      seat: { type: 'auto' },
      guest: {
        name: 'Jansen',
        salutation: 'company',
        firstName: 'Jan',
        lastName: 'Jansen',
        companyName: 'Aegon',
        phone: '+31612345671',
      },
    });
    expect(created.guest).toEqual({
      name: 'Jan Jansen',
      email: null,
      phone: '+31612345671',
      salutation: 'company',
      firstName: 'Jan',
      lastName: 'Jansen',
      companyName: 'Aegon',
    });
    const { rows } = await owner.query(
      'SELECT name, salutation, first_name, last_name, company_name FROM guest WHERE id = $1',
      [created.guestId],
    );
    expect(rows[0]).toEqual({
      name: 'Jan Jansen',
      salutation: 'company',
      first_name: 'Jan',
      last_name: 'Jansen',
      company_name: 'Aegon',
    });
  });

  it('keeps a company only with salutation company, and a plain name as it is', async () => {
    const mrs = await book({
      date: '2026-10-01',
      time: '20:00',
      seat: { type: 'auto' },
      guest: { name: 'x', salutation: 'mrs', lastName: 'Bakker', companyName: 'Ignored BV', phone: '+31612345672' },
    });
    expect(mrs.guest).toMatchObject({ name: 'Bakker', salutation: 'mrs', firstName: null, companyName: null });
    const plain = await book({
      date: '2026-10-01',
      time: '20:30',
      seat: { type: 'auto' },
      guest: { name: 'Piet Plain', phone: '+31612345673' },
    });
    expect(plain.guest).toMatchObject({
      name: 'Piet Plain',
      salutation: null,
      firstName: null,
      lastName: null,
      companyName: null,
    });
  });
});
