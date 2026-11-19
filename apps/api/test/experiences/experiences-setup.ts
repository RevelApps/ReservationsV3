import type { INestApplication } from '@nestjs/common';
import {
  BookingExperience,
  type CreateBookingExperienceRequest,
  ErrorEnvelope,
  LocationSettings,
} from '@guestit/contracts';
import request from 'supertest';
import { expect } from 'vitest';
import type { Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';

/**
 * Block B32 test helpers. The restaurant (capacity-setup.ts): dinner every
 * day 17:00–22:00 named "Diner", Europe/Amsterdam; K1, K2 (4 seats), S1, S2
 * (2 seats) and S1+S2. Its public address is `pub-<key>`.
 */

export const err = (res: request.Response) => ErrorEnvelope.parse(res.body).error;

/** A complete experience: "come at 17:30 instead", two to six guests, a welcome drink each. */
export const experienceBody = (
  extra: Partial<CreateBookingExperienceRequest> = {},
): CreateBookingExperienceRequest => ({
  name: 'Vroege vogels',
  internalDescription: 'Vult de eerste ronde',
  guestTitle: 'Kom iets eerder',
  guestText: 'Kies {alternative} in plaats van {chosen} en krijg {reward}.',
  mode: 'manual',
  weekdays: [],
  validFrom: null,
  validUntil: null,
  windowStart: '17:00',
  windowEnd: '18:00',
  excludedDates: [],
  serviceName: 'Diner',
  minParty: 2,
  maxParty: 6,
  fixedTimes: ['17:30'],
  shiftEarlier: [],
  shiftLater: [],
  dailyCap: 5,
  totalCap: null,
  durationMinutes: 90,
  minLeadMinutes: 0,
  rewardKind: 'welcome_drink',
  rewardLabel: 'een gratis welkomstdrankje',
  rewardBasis: 'per_person',
  rewardQuantity: 1,
  rewardUnitCost: '4.50',
  guestConditions: 'Bij aankomst vóór 18:00.',
  ...extra,
});

export function staffApi(r: Restaurant) {
  return (method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, payload?: object) =>
    method === 'get'
      ? r.admin.send('get', path)
      : r.admin.send(method, path, payload ?? {}, { headers: idempotency() });
}

/** Creates an experience and publishes it (it starts paused). */
export async function publishedExperience(
  r: Restaurant,
  extra: Partial<CreateBookingExperienceRequest> = {},
): Promise<BookingExperience> {
  const send = staffApi(r);
  const created = await send('post', r.path('/booking-experiences'), experienceBody(extra));
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const draft = BookingExperience.parse(created.body);
  const active = await send('post', r.path(`/booking-experiences/${draft.id}/activate`), { version: draft.version });
  expect(active.status, JSON.stringify(active.body)).toBe(200);
  return BookingExperience.parse(active.body);
}

/** The master switch (P18; DR-95 d) through the location settings. */
export async function setMasterSwitch(r: Restaurant, on: boolean): Promise<void> {
  const send = staffApi(r);
  const { locationId: _l, inherited, ...local } = LocationSettings.parse((await send('get', r.path('/settings'))).body);
  const overrides = Object.fromEntries(
    Object.entries(inherited).map(([key, v]) => [key, v.source === 'location' ? v.value : null]),
  );
  const res = await send('put', r.path('/settings'), { ...local, overrides, widgetBookingExperiences: on });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

let ips = 0;

/** A guest on the booking page, each from their own address (rate limits per IP). */
export function guestClient(app: INestApplication) {
  const ip = `203.0.113.${(ips = (ips % 250) + 1)}`;
  const server = () => request(app.getHttpServer());
  return {
    get: (path: string) => server().get(path).set('X-Forwarded-For', ip),
    post: (path: string, body: object) => server().post(path).set('X-Forwarded-For', ip).set(idempotency()).send(body),
  };
}

let guests = 0;

export const publicBooking = (extra: Record<string, unknown> = {}) => ({
  date: '2026-10-02',
  time: '17:30',
  partySize: 2,
  language: 'nl',
  guest: { name: 'Sanne de Vries', email: `exp-guest-${(guests += 1)}@example.test`, phone: '+31 6 1234 5678' },
  ...extra,
});
