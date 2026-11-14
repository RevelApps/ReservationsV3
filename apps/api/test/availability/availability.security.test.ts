import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Browser, createStaff, errorOf } from '../support/auth-client';
import { grant, signIn } from '../support/authz';
import { FakeClock, onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';

// Block B14: who may read availability — the real guard, sessions and
// permission matrix (reservation.read). Out of scope answers 404.

let tdb: TestDatabase;
let app: INestApplication;
let r: Restaurant;
let otherLocation: string;
type Who = 'floor' | 'host' | 'readOnly' | 'otherManager';
const browsers = {} as Record<Who, Browser>;
const DAY = '/availability?date=2026-09-22&pax=2&channel=counter';
const MONTH = '/availability/month?month=2026-09&pax=2&channel=online';

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({
    url: tdb.appUrl,
    memberships: false,
    clock: new FakeClock(new Date('2026-09-20T10:00:00.000Z')),
  });
  r = await restaurant(app, 'availability-sec');
  otherLocation = (
    await services(app).locations.create(
      { organisationId: r.scope.organisationId },
      { ...onboardingCommand('availability-sec2').firstLocation, slug: 'other', publicSlug: 'availability-sec-other' },
      { actorType: 'system', actorId: null },
    )
  ).id;
  const roles: [Who, string, string][] = [
    ['floor', 'floor_staff', r.scope.locationId],
    ['host', 'host', r.scope.locationId],
    ['readOnly', 'read_only', r.scope.locationId],
    ['otherManager', 'location_manager', otherLocation],
  ];
  for (const [who, role, locationId] of roles) {
    const user = await createStaff(app);
    await grant(app, user.id, { organisationId: r.scope.organisationId, locationId }, role);
    browsers[who] = await signIn(app, user.email);
  }
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

describe('reading availability (reservation.read)', () => {
  it('without a session: 401', async () => {
    const anonymous = new Browser(app);
    expect((await anonymous.send('get', r.path(DAY))).status).toBe(401);
    expect((await anonymous.send('get', r.path(MONTH))).status).toBe(401);
  });

  it('every role of the location with reservation.read may read it', async () => {
    for (const who of ['floor', 'host', 'readOnly'] as const) {
      expect((await browsers[who].send('get', r.path(DAY))).status, who).toBe(200);
      expect((await browsers[who].send('get', r.path(MONTH))).status, who).toBe(200);
    }
  });

  it('a manager of another location gets NOT_FOUND here, and a read of their own location works', async () => {
    expect(errorOf(await browsers.otherManager.send('get', r.path(DAY))).code).toBe('NOT_FOUND');
    expect(errorOf(await browsers.otherManager.send('get', r.path(MONTH))).code).toBe('NOT_FOUND');
    const own = `/orgs/${r.scope.organisationId}/locations/${otherLocation}${DAY}`;
    expect((await browsers.otherManager.send('get', own)).status).toBe(200);
  });

  it('the route answers GET only: no write exists', async () => {
    expect((await r.admin.send('post', r.path('/availability'), {})).status).toBe(404);
  });
});
