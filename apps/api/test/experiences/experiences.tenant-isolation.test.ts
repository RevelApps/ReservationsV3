import type { INestApplication } from '@nestjs/common';
import { type BookingExperience, PublicReservationResult, Reservation } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { err, experienceBody, guestClient, publicBooking, publishedExperience } from './experiences-setup';

// Block B32 — Booking Experiences never cross a tenant (FEAT-007 § 10;
// CLAUDE.md § 7, three locks): another organisation's experience or
// redemption is 404 through either organisation's URL; a booking page never
// accepts another location's experience (422 unknown, nothing booked, no
// signal counted); row-level security keeps the four new tables to the
// tenant context.

let tdb: TestDatabase;
let app: INestApplication;
let a: Restaurant;
let b: Restaurant;
let aExperience: BookingExperience;
let aReservation: Reservation;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  process.env.PUBLIC_BOOKING_BASE_URL = 'https://reserve.test.invalid/';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  a = await restaurant(app, 'exp-iso-a');
  b = await restaurant(app, 'exp-iso-b');
  aExperience = await publishedExperience(a, { name: 'Alleen A' });
  await publishedExperience(b, { name: 'Alleen B' });
  const res = await guestClient(app).post(
    '/public/book/pub-exp-iso-a/reservations',
    publicBooking({ experience: { id: aExperience.id, originalTime: '19:30' } }),
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const id = PublicReservationResult.parse(res.body).reservation.id;
  aReservation = Reservation.parse((await a.admin.send('get', a.path(`/reservations/${id}`))).body);
  const issued = await a.admin.send(
    'post',
    a.path(`/reservations/${id}/redemptions`),
    { version: aReservation.version },
    { headers: idempotency() },
  );
  expect(issued.status, JSON.stringify(issued.body)).toBe(201);
  aReservation = Reservation.parse(issued.body);
}, 180_000);

afterAll(async () => {
  delete process.env.TRUST_PROXY;
  delete process.env.PUBLIC_BOOKING_BASE_URL;
  await app?.close();
  await tdb?.stop();
});

describe('Booking Experience isolation', () => {
  it("another organisation's experience is 404 for every route, through either organisation's URL", async () => {
    for (const path of [a.path, b.path]) {
      const at = (suffix: string) => path(`/booking-experiences/${aExperience.id}${suffix}`);
      const send = (method: 'post' | 'put' | 'delete', url: string, body: object = {}) =>
        b.admin.send(method, url, body, { headers: idempotency() });
      expect((await b.admin.send('get', at(''))).status).toBe(404);
      expect((await send('put', at(''), { ...experienceBody(), version: aExperience.version })).status).toBe(404);
      expect((await send('post', at('/pause'), { version: aExperience.version })).status).toBe(404);
      expect((await send('post', at('/activate'), { version: aExperience.version })).status).toBe(404);
      expect((await send('delete', at(''))).status).toBe(404);
    }
    const list = await b.admin.send('get', b.path('/booking-experiences'));
    expect((list.body.items as BookingExperience[]).map((x) => x.name)).toEqual(['Alleen B']);
    expect(
      JSON.stringify(
        (await b.admin.send('get', b.path('/reports/booking-experiences?from=2026-10-01&to=2026-10-03'))).body,
      ),
    ).not.toContain('Alleen A');
  });

  it("another organisation's reward cannot be issued or corrected", async () => {
    const redemptionId = aReservation.experience!.redemptions[0]!.id;
    for (const path of [a.path, b.path]) {
      const issue = await b.admin.send(
        'post',
        path(`/reservations/${aReservation.id}/redemptions`),
        { version: aReservation.version },
        { headers: idempotency() },
      );
      expect(issue.status).toBe(404);
      const reverse = await b.admin.send(
        'post',
        path(`/reservations/${aReservation.id}/redemptions/${redemptionId}/reverse`),
        { version: aReservation.version, reason: 'Overgenomen' },
        { headers: idempotency() },
      );
      expect(reverse.status).toBe(404);
    }
    const own = Reservation.parse((await a.admin.send('get', a.path(`/reservations/${aReservation.id}`))).body);
    expect(own.experience).toMatchObject({ used: 2, redemptions: [{ status: 'applied' }] });
  });

  it("a booking page never takes another location's experience, and counts no signal for it", async () => {
    const guest = guestClient(app);
    const hold = await guest.post('/public/book/pub-exp-iso-b/holds', {
      date: '2026-10-02',
      time: '17:30',
      partySize: 2,
      experienceId: aExperience.id,
    });
    expect(hold.status).toBe(422);
    const booking = await guest.post(
      '/public/book/pub-exp-iso-b/reservations',
      publicBooking({ experience: { id: aExperience.id, originalTime: '19:30' } }),
    );
    expect(booking.status).toBe(422);
    expect(err(booking).details).toEqual([{ field: 'experience.id', code: 'unknown' }]);
    const event = await guest.post('/public/book/pub-exp-iso-b/experience-events', {
      sessionId: '0192f0a0-0000-7000-8000-00000000cc01',
      experienceId: aExperience.id,
      date: '2026-10-02',
      chosenTime: '19:30',
      alternativeTime: '17:30',
      partySize: 2,
      kind: 'shown',
    });
    expect(event.status).toBe(422);
    const offers = await guest.get('/public/book/pub-exp-iso-b/experiences?date=2026-10-02&time=19:30&pax=2');
    expect(JSON.stringify(offers.body)).not.toContain(aExperience.id);
  });

  it('row-level security: the application login sees only the rows of its own tenant context', async () => {
    const client = new Client({ connectionString: tdb.appUrl });
    await client.connect();
    try {
      await client.query('BEGIN');
      for (const table of [
        'booking_experience',
        'reservation_experience',
        'benefit_redemption',
        'booking_experience_event',
      ]) {
        expect((await client.query(`SELECT 1 FROM ${table}`)).rows, table).toEqual([]);
      }
      await client.query(`SELECT set_config('app.organisation_id', $1, true)`, [b.scope.organisationId]);
      expect((await client.query('SELECT name FROM booking_experience')).rows).toEqual([{ name: 'Alleen B' }]);
      expect((await client.query('SELECT 1 FROM benefit_redemption')).rows).toEqual([]);
      await expect(
        client.query(
          `INSERT INTO benefit_redemption (organisation_id, location_id, reservation_id, quantity, applied_at)
           VALUES ($1, $2, $3, 1, now())`,
          [a.scope.organisationId, a.scope.locationId, aReservation.id],
        ),
      ).rejects.toThrow(/row-level security/);
    } finally {
      await client.query('ROLLBACK');
      await client.end();
    }
  });
});
