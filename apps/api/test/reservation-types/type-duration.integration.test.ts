import type { INestApplication } from '@nestjs/common';
import { DayAvailability, Reservation, ReservationResult, ReservationType } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// ZC item 8 — a fixed stay per reservation type (as Zenchef's duration per
// booking type) against a real database: a booking with the type lasts the
// type's stay unless it names its own length; null keeps the usual stay rule;
// availability for the type offers that stay; editing the type never changes
// a reservation.
//
// The restaurant (capacity-setup.ts): dinner every day 17:00–22:00, zones
// Kamer (K1, K2) and Serre (S1, S2, S1+S2), the usual stay 90 minutes,
// Europe/Amsterdam. The clock stands on Thursday 24 September 2026, 12:00;
// bookings are on Tuesday 29 September and the days after it.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const TUE = '2026-09-29';
// Each scenario books on a day of its own, so no zone fills up across tests.
const WED = '2026-09-30';
const THU = '2026-10-01';

const send = (method: 'get' | 'post' | 'put' | 'patch', path: string, payload?: object) =>
  method === 'get' ? r.admin.send('get', path) : r.admin.send(method, path, payload ?? {}, { headers: idempotency() });

async function addType(name: string, durationMinutes?: number | null): Promise<ReservationType> {
  const res = await send('post', r.path('/reservation-types'), {
    name,
    colour: '#a8761f',
    active: true,
    ...(durationMinutes !== undefined ? { durationMinutes } : {}),
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return ReservationType.parse(res.body);
}

async function booked(body: Record<string, unknown>): Promise<Reservation> {
  const res = await send('post', r.path('/reservations'), {
    date: TUE,
    time: '18:00',
    partySize: 2,
    channel: 'counter',
    seat: { type: 'zone', id: r.kamer.id },
    ...body,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return ReservationResult.parse(res.body).reservation;
}

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'tdur-a');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('the stay of a type (ZC item 8)', () => {
  it('is saved, returned and audited; null (the usual rule) is the default; left out keeps it', async () => {
    const plain = await addType('Diner');
    expect(plain.durationMinutes).toBeNull();
    const tasting = await addType('Proeverij', 150);
    expect(tasting.durationMinutes).toBe(150);
    const { name, colour, active, version } = tasting;
    const kept = await send('put', r.path(`/reservation-types/${tasting.id}`), { name, colour, active, version });
    expect(kept.status, JSON.stringify(kept.body)).toBe(200);
    expect(ReservationType.parse(kept.body).durationMinutes).toBe(150);
    const borrel = await addType('Borrel');
    const refused = await send('put', r.path(`/reservation-types/${borrel.id}`), {
      name: borrel.name,
      colour: borrel.colour,
      active: true,
      version: borrel.version,
      durationMinutes: 10,
    });
    expect(refused.status).toBe(422);
    const { rows } = await owner.query<{ after: { durationMinutes: number | null } }>(
      `SELECT after_json AS after FROM audit_event WHERE action = 'reservationtype.create' AND entity_id = $1`,
      [tasting.id],
    );
    expect(rows[0]!.after.durationMinutes).toBe(150);
  });

  it('a booking with the type lasts its stay; a named length wins; without a type the usual 90 minutes', async () => {
    const tasting = await addType('Chef’s menu', 150);
    expect((await booked({ reservationTypeId: tasting.id })).durationMinutes).toBe(150);
    expect((await booked({ reservationTypeId: tasting.id, time: '18:15', durationMinutes: 60 })).durationMinutes).toBe(
      60,
    );
    expect((await booked({ time: '18:30' })).durationMinutes).toBe(90);
  });

  it('a new party size keeps the type’s stay; changing the type’s stay changes no reservation', async () => {
    const tasting = await addType('Wijnspijs', 120);
    const reservation = await booked({ reservationTypeId: tasting.id, date: WED, time: '17:00' });
    expect(reservation.durationMinutes).toBe(120);
    const changed = await send('patch', r.path(`/reservations/${reservation.id}`), {
      version: reservation.version,
      patch: { partySize: 3 },
    });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expect(ReservationResult.parse(changed.body).reservation.durationMinutes).toBe(120);
    const { name, colour, active, version } = tasting;
    const edited = await send('put', r.path(`/reservation-types/${tasting.id}`), {
      name,
      colour,
      active,
      version,
      durationMinutes: 180,
    });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    const again = Reservation.parse((await send('get', r.path(`/reservations/${reservation.id}`))).body);
    expect(again.durationMinutes).toBe(120);
  });

  it('availability for the type offers its stay only', async () => {
    const tasting = await addType('Avondvullend', 180);
    const res = await send('get', r.path(`/availability?date=${THU}&pax=2&channel=counter&type=${tasting.id}`));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const slots = DayAvailability.parse(res.body).slots;
    expect(slots.length).toBeGreaterThan(0);
    expect(slots.every((slot) => slot.durationMinutes === 180 && !slot.shortened)).toBe(true);
  });

  it('availability and the booking use the same stay; a later change of type keeps the length', async () => {
    const FRI = '2026-10-02';
    const tasting = await addType('Proeverij', 150);
    const res = await send('get', r.path(`/availability?date=${FRI}&pax=2&channel=counter&type=${tasting.id}`));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const slot = DayAvailability.parse(res.body).slots[0]!;
    const reservation = await booked({ reservationTypeId: tasting.id, date: FRI, time: slot.time });
    expect(reservation.durationMinutes).toBe(slot.durationMinutes);
    expect(reservation.durationMinutes).toBe(150);
    // Decision (Alex): another type on an existing reservation keeps its length; staff adjust it themselves.
    const other = await addType('Kort', 60);
    const changed = await send('patch', r.path(`/reservations/${reservation.id}`), {
      version: reservation.version,
      patch: { reservationTypeId: other.id },
    });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expect(ReservationResult.parse(changed.body).reservation.durationMinutes).toBe(150);
  });
});
