import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import {
  BookingExperience,
  BookingExperienceList,
  ErrorEnvelope,
  ExperienceOffers,
  ExperienceReport,
  PublicLocation,
  PublicReservationResult,
  Reservation,
} from '@guestit/contracts';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { experienceBody, guestClient, publicBooking, staffApi } from './experiences-setup';

// Block B32 — the Booking Experience payloads match the generated OpenAPI
// document (FEAT-007 § 10 "Contract"): every status a route answers is
// declared, and every body parses with its contract schema.

type Operation = { responses: Record<string, unknown> };
const doc = JSON.parse(readFileSync(require.resolve('@guestit/contracts/openapi.json'), 'utf8')) as {
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, { properties?: Record<string, unknown>; required?: string[] }> };
};

let tdb: TestDatabase;
let app: INestApplication;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const base = '/orgs/{orgId}/locations/{locationId}';

function check(res: request.Response, method: string, path: string, schema: z.ZodType): void {
  const declared = doc.paths[path]?.[method]?.responses ?? {};
  expect(Object.keys(declared), `${method.toUpperCase()} ${path} declares ${res.status}`).toContain(String(res.status));
  const parsed = res.status >= 300 ? ErrorEnvelope.safeParse(res.body) : schema.safeParse(res.body);
  expect(parsed.success, JSON.stringify(res.body)).toBe(true);
}

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  process.env.PUBLIC_BOOKING_BASE_URL = 'https://reserve.test.invalid/';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'exp-contract');
}, 180_000);

afterAll(async () => {
  delete process.env.TRUST_PROXY;
  delete process.env.PUBLIC_BOOKING_BASE_URL;
  await app?.close();
  await tdb?.stop();
});

describe('Booking Experiences match the contract', () => {
  it('the document declares the reservation fields and the public flag', () => {
    expect(doc.components.schemas.Reservation!.required).toEqual(
      expect.arrayContaining(['experience', 'hasExperience', 'experienceIssued']),
    );
    expect(doc.components.schemas.PublicLocation!.required).toContain('bookingExperiences');
    expect(Object.keys(doc.components.schemas.ExperienceOffers!.properties!)).toEqual(['chosenTime', 'offers']);
  });

  it('settings, offers, booking, signals, rewards and the report answer as declared', async () => {
    const send = staffApi(r);
    const created = await send('post', r.path('/booking-experiences'), experienceBody());
    check(created, 'post', `${base}/booking-experiences`, BookingExperience);
    const x = BookingExperience.parse(created.body);
    const incomplete = await send('put', r.path(`/booking-experiences/${x.id}`), { ...experienceBody(), version: 9 });
    check(incomplete, 'put', `${base}/booking-experiences/{experienceId}`, BookingExperience);
    const active = await send('post', r.path(`/booking-experiences/${x.id}/activate`), { version: x.version });
    check(active, 'post', `${base}/booking-experiences/{experienceId}/activate`, BookingExperience);
    check(
      await send('get', r.path('/booking-experiences')),
      'get',
      `${base}/booking-experiences`,
      BookingExperienceList,
    );
    check(
      await send('get', r.path(`/booking-experiences/${x.id}`)),
      'get',
      `${base}/booking-experiences/{experienceId}`,
      BookingExperience,
    );

    const guest = guestClient(app);
    check(await guest.get('/public/book/pub-exp-contract'), 'get', '/public/book/{slug}', PublicLocation);
    check(
      await guest.get('/public/book/pub-exp-contract/experiences?date=2026-10-02&time=19:30&pax=2'),
      'get',
      '/public/book/{slug}/experiences',
      ExperienceOffers,
    );
    const event = await guest.post('/public/book/pub-exp-contract/experience-events', {
      sessionId: '0192f0a0-0000-7000-8000-00000000dd01',
      experienceId: x.id,
      date: '2026-10-02',
      chosenTime: '19:30',
      alternativeTime: '17:30',
      partySize: 2,
      kind: 'shown',
    });
    check(event, 'post', '/public/book/{slug}/experience-events', z.unknown());
    const booked = await guest.post(
      '/public/book/pub-exp-contract/reservations',
      publicBooking({ experience: { id: x.id, originalTime: '19:30' } }),
    );
    check(booked, 'post', '/public/book/{slug}/reservations', PublicReservationResult);
    const refused = await guest.post(
      '/public/book/pub-exp-contract/reservations',
      publicBooking({ time: '18:00', experience: { id: x.id, originalTime: '19:30' } }),
    );
    expect(refused.status).toBe(409);
    check(refused, 'post', '/public/book/{slug}/reservations', PublicReservationResult);

    const id = PublicReservationResult.parse(booked.body).reservation.id;
    const reservation = Reservation.parse((await send('get', r.path(`/reservations/${id}`))).body);
    const issued = await send('post', r.path(`/reservations/${id}/redemptions`), { version: reservation.version });
    check(issued, 'post', `${base}/reservations/{reservationId}/redemptions`, Reservation);
    const again = await send('post', r.path(`/reservations/${id}/redemptions`), { version: issued.body.version });
    check(again, 'post', `${base}/reservations/{reservationId}/redemptions`, Reservation);
    const redemptionId = Reservation.parse(issued.body).experience!.redemptions[0]!.id;
    const reversed = await send('post', r.path(`/reservations/${id}/redemptions/${redemptionId}/reverse`), {
      version: issued.body.version,
      reason: 'Correctie',
    });
    check(reversed, 'post', `${base}/reservations/{reservationId}/redemptions/{redemptionId}/reverse`, Reservation);

    check(
      await send('get', r.path('/reports/booking-experiences?from=2026-09-24&to=2026-10-24')),
      'get',
      `${base}/reports/booking-experiences`,
      ExperienceReport,
    );
    const inUse = await send('delete', r.path(`/booking-experiences/${x.id}`));
    expect(inUse.status).toBe(409);
    check(inUse, 'delete', `${base}/booking-experiences/{experienceId}`, z.unknown());
  });
});
