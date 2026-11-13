import type { INestApplication } from '@nestjs/common';
import { Combination, Table, Zone } from '@guestit/contracts';
import { expect } from 'vitest';
import { CapacityService } from '../../src/modules/capacity/capacity.service';
import { type CreateReservationInput, ReservationsService } from '../../src/modules/reservations/reservations.service';
import { createStaff } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { onboardingCommand, services } from '../support/test-app';

/**
 * A restaurant for the capacity tests (block B12), configured through the
 * API: dinner every day 17:00–22:00 (online too; capacity inherit), a late
 * service 21:30–01:00 on Tuesday (own limit 100) that overlaps it, zone Kamer (K1: 4, K2: 4) and zone Serre (S1, S2:
 * 2 each, combination S1+S2: 4), the default stay and turn time (90 and 15 minutes), Europe/Amsterdam.
 */
export interface Restaurant {
  scope: { organisationId: string; locationId: string };
  admin: Awaited<ReturnType<typeof signIn>>;
  adminId: string;
  capacity: CapacityService;
  /** Reservations are created and cancelled through the domain service since block B13. */
  reservations: ReservationsService;
  kamer: Zone;
  serre: Zone;
  k1: Table;
  k2: Table;
  s1: Table;
  s2: Table;
  duo: Combination;
  path: (suffix: string) => string;
  dinnerIds: Record<number, string>;
  lateId: string;
}

export async function restaurant(app: INestApplication, key: string): Promise<Restaurant> {
  const org = await services(app).onboarding.createOrganisation(onboardingCommand(key));
  const user = await createStaff(app);
  await grant(app, user.id, { organisationId: org.organisationId }, 'organisation_admin');
  const admin = await signIn(app, user.email);
  const path = (suffix: string) => `/orgs/${org.organisationId}/locations/${org.locationId}${suffix}`;
  const post = async <T>(suffix: string, body: object, schema: { parse: (v: unknown) => T }): Promise<T> => {
    const res = await admin.send('post', path(suffix), body, { headers: idempotency() });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return schema.parse(res.body);
  };
  const dinnerIds: Record<number, string> = {};
  for (let weekday = 1; weekday <= 7; weekday += 1) {
    const res = await admin.send(
      'post',
      path('/services'),
      { weekday, name: 'Diner', startTime: '17:00', endTime: '22:00' },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    dinnerIds[weekday] = res.body.id;
  }
  const late = await admin.send(
    'post',
    path('/services'),
    { weekday: 2, name: 'Laat', startTime: '21:30', endTime: '01:00', capacity: { mode: 'own', value: 100 } },
    { headers: idempotency() },
  );
  expect(late.status, JSON.stringify(late.body)).toBe(201);
  const kamer = await post('/zones', { name: 'Kamer' }, Zone);
  const serre = await post('/zones', { name: 'Serre', sortOrder: 1 }, Zone);
  const k1 = await post('/tables', { zoneId: kamer.id, label: 'K1', seats: 4 }, Table);
  const k2 = await post('/tables', { zoneId: kamer.id, label: 'K2', seats: 4 }, Table);
  const s1 = await post('/tables', { zoneId: serre.id, label: 'S1', seats: 2 }, Table);
  const s2 = await post('/tables', { zoneId: serre.id, label: 'S2', seats: 2 }, Table);
  const duo = await post(
    '/table-combinations',
    { zoneId: serre.id, name: 'S1+S2', tableIds: [s1.id, s2.id], seats: 4 },
    Combination,
  );
  return {
    scope: { organisationId: org.organisationId, locationId: org.locationId },
    admin,
    adminId: user.id,
    capacity: app.get(CapacityService),
    reservations: app.get(ReservationsService),
    kamer,
    serre,
    k1,
    k2,
    s1,
    s2,
    duo,
    path,
    dinnerIds,
    lateId: late.body.id,
  };
}

/** A reservation request on Tuesday 22 September 2026 (Europe/Amsterdam). */
export const booking = (extra: Partial<CreateReservationInput> = {}): CreateReservationInput =>
  ({
    date: '2026-09-22',
    time: '19:00',
    partySize: 4,
    channel: 'counter',
    durationMinutes: 105,
    bookingStatus: 'confirmed',
    source: 'phone',
    ...extra,
  }) as CreateReservationInput;
