import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiError } from '../../src/common/api-error';
import { createStaff } from '../support/auth-client';
import { grant } from '../support/authz';
import { onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { booking, restaurant, type Restaurant } from '../capacity/capacity-setup';

// Block B13 acceptance 5 and prototype `acc` 29–32: the permission of every
// action is enforced in the domain service, with the real permission matrix,
// not only in a route. Floor Staff set arrived, seated and done, and are
// refused create, change, cancel, no-show, restore and confirming a request.

let tdb: TestDatabase;
let app: INestApplication;
let r: Restaurant;
type Who = 'floor' | 'host' | 'reservations' | 'readOnly' | 'otherManager';
const ids = {} as Record<Who, string>;
const as = (who: Who) => ({ actorType: 'staff' as const, actorId: ids[who] });
const admin = () => ({ actorType: 'staff' as const, actorId: r.adminId });

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false });
  r = await restaurant(app, 'reservations-sec');
  const other = (
    await services(app).locations.create(
      { organisationId: r.scope.organisationId },
      { ...onboardingCommand('reservations-sec2').firstLocation, slug: 'other', publicSlug: 'reservations-sec-other' },
      { actorType: 'system', actorId: null },
    )
  ).id;
  const roles: [Who, string, string][] = [
    ['floor', 'floor_staff', r.scope.locationId],
    ['host', 'host', r.scope.locationId],
    ['reservations', 'reservation_manager', r.scope.locationId],
    ['readOnly', 'read_only', r.scope.locationId],
    ['otherManager', 'location_manager', other],
  ];
  for (const [who, role, locationId] of roles) {
    const user = await createStaff(app);
    await grant(app, user.id, { organisationId: r.scope.organisationId, locationId }, role);
    ids[who] = user.id;
  }
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

let week = 0;
const fresh = (extra: Parameters<typeof booking>[0] = {}) =>
  booking({ date: new Date(Date.UTC(2026, 8, 22 + 7 * week++)).toISOString().slice(0, 10), seatId: r.k1.id, ...extra });

async function code(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ApiError);
  return (error as ApiError).code;
}

describe('Floor Staff (decision B3; acc 30, 31)', () => {
  it('set arrived, seated and done', async () => {
    const made = await r.reservations.create(r.scope, fresh(), admin());
    for (const visit of ['arrived', 'seated', 'done'] as const) {
      expect((await r.reservations.setVisit(r.scope, made.id, visit, as('floor'))).visitStatus).toBe(visit);
    }
  });

  it('are refused create, change, cancel, no-show, restore and confirming a request — in the domain', async () => {
    const made = await r.reservations.create(r.scope, fresh(), admin());
    const request = await r.reservations.create(
      r.scope,
      fresh({ seatId: undefined, zoneId: r.kamer.id, bookingStatus: 'request' }),
      admin(),
    );
    const floor = as('floor');
    expect(await code(r.reservations.create(r.scope, fresh(), floor))).toBe('FORBIDDEN');
    expect(await code(r.reservations.update(r.scope, made.id, { version: 1, occasion: 'Nee' }, floor))).toBe(
      'FORBIDDEN',
    );
    expect(await code(r.reservations.cancel(r.scope, made.id, floor))).toBe('FORBIDDEN');
    expect(await code(r.reservations.markNoShow(r.scope, made.id, floor))).toBe('FORBIDDEN');
    expect(await code(r.reservations.restore(r.scope, made.id, floor))).toBe('FORBIDDEN');
    expect(await code(r.reservations.confirmRequest(r.scope, request.id, floor))).toBe('FORBIDDEN');
    expect((await r.reservations.get(r.scope, made.id)).version).toBe(1);
  });
});

describe('the other roles (acc 29, 32)', () => {
  it('hosts create, change, cancel and record no-shows, but never override capacity', async () => {
    const host = as('host');
    const made = await r.reservations.create(r.scope, fresh(), host);
    expect((await r.reservations.update(r.scope, made.id, { version: 1, occasion: 'Gastvrouw' }, host)).occasion).toBe(
      'Gastvrouw',
    );
    await r.reservations.markNoShow(r.scope, made.id, host);
    await r.reservations.restore(r.scope, made.id, host);
    await r.reservations.cancel(r.scope, made.id, host);
    const override = await code(
      r.reservations.create(
        r.scope,
        fresh({ time: '15:00', override: { codes: ['outside-service'], reason: 'VIP' } }),
        host,
      ),
    );
    expect(override).toBe('FORBIDDEN');
  });

  it('reservation managers may override with a reason', async () => {
    const made = await r.reservations.create(
      r.scope,
      fresh({ time: '15:00', override: { codes: ['outside-service'], reason: 'Lunch op verzoek' } }),
      as('reservations'),
    );
    expect(made.overridden).toEqual(['outside-service']);
  });

  it('read-only users do nothing, not even the visit status', async () => {
    const made = await r.reservations.create(r.scope, fresh(), admin());
    const viewer = as('readOnly');
    expect(await code(r.reservations.setVisit(r.scope, made.id, 'arrived', viewer))).toBe('FORBIDDEN');
    expect(await code(r.reservations.cancel(r.scope, made.id, viewer))).toBe('FORBIDDEN');
  });

  it('a manager of another location gets NOT_FOUND here', async () => {
    const made = await r.reservations.create(r.scope, fresh(), admin());
    const outsider = as('otherManager');
    expect(await code(r.reservations.create(r.scope, fresh(), outsider))).toBe('NOT_FOUND');
    expect(await code(r.reservations.cancel(r.scope, made.id, outsider))).toBe('NOT_FOUND');
    expect(await code(r.reservations.setVisit(r.scope, made.id, 'arrived', outsider))).toBe('NOT_FOUND');
  });

  it('a staff actor without a user id is refused', async () => {
    expect(await code(r.reservations.create(r.scope, fresh(), { actorType: 'staff', actorId: null }))).toBe(
      'FORBIDDEN',
    );
  });
});
