import type { INestApplication } from '@nestjs/common';
import { Service } from '@guestit/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Browser, createStaff, errorOf } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B09: who may configure services and read the operational day — the
// real guard, real sessions and the permission matrix in the database
// (docs/security/AUTHORIZATION-MATRIX.md: settings.modify, reservation.read).
// Every change needs the CSRF token and an Idempotency-Key.

let tdb: TestDatabase;
let app: INestApplication;
let org: { organisationId: string; locationId: string };
let otherLocation: string;
type Who = 'admin' | 'manager' | 'otherManager' | 'host' | 'floor' | 'readOnly';
const browsers = {} as Record<Who, Browser>;
let service: Service;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false });
  const { onboarding, locations } = services(app);
  org = await onboarding.createOrganisation(onboardingCommand('services-sec'));
  otherLocation = (
    await locations.create(
      { organisationId: org.organisationId },
      { ...onboardingCommand('services-sec2').firstLocation, slug: 'other', publicSlug: 'services-sec-other' },
      { actorType: 'system', actorId: null },
    )
  ).id;
  const roles: [Who, string, 'org' | 'location' | 'other'][] = [
    ['admin', 'organisation_admin', 'org'],
    ['manager', 'location_manager', 'location'],
    ['otherManager', 'location_manager', 'other'],
    ['host', 'host', 'location'],
    ['floor', 'floor_staff', 'location'],
    ['readOnly', 'read_only', 'location'],
  ];
  for (const [who, role, where] of roles) {
    const user = await createStaff(app);
    const scope =
      where === 'org'
        ? { organisationId: org.organisationId }
        : { organisationId: org.organisationId, locationId: where === 'location' ? org.locationId : otherLocation };
    await grant(app, user.id, scope, role);
    browsers[who] = await signIn(app, user.email);
  }
  service = Service.parse(
    (
      await browsers.admin.send(
        'post',
        path('/services'),
        { weekday: 2, name: 'Diner', startTime: '17:00', endTime: '22:00' },
        { headers: idempotency() },
      )
    ).body,
  );
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

const path = (suffix: string, locationId = org.locationId) =>
  `/orgs/${org.organisationId}/locations/${locationId}${suffix}`;
const newService = { weekday: 3, name: 'Lunch', startTime: '12:00', endTime: '14:00' };

describe('authentication and request rules', () => {
  it('without a session every service route answers 401', async () => {
    const anonymous = new Browser(app);
    for (const suffix of ['/services', '/service-exceptions', '/service-settings', '/operational-day']) {
      expect((await anonymous.send('get', path(suffix))).status, suffix).toBe(401);
    }
    expect((await anonymous.send('post', path('/services'), newService, { headers: idempotency() })).status).toBe(401);
  });

  it('a change without the CSRF token is refused (403), without an Idempotency-Key too (400)', async () => {
    const noCsrf = await browsers.admin.send('post', path('/services'), newService, {
      csrf: null,
      headers: idempotency(),
    });
    expect(noCsrf.status).toBe(403);
    expect(errorOf(noCsrf).code).toBe('CSRF_INVALID');
    const noKey = await browsers.admin.send('post', path('/services'), newService);
    expect(noKey.status).toBe(400);
    expect(errorOf(noKey).code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    const noKeySettings = await browsers.admin.send('put', path('/service-settings'), {});
    expect(noKeySettings.status).toBe(400);
  });

  it('a body naming a location or organisation is refused; scope comes only from the path', async () => {
    const res = await browsers.admin.send(
      'post',
      path('/services'),
      { ...newService, locationId: otherLocation },
      { headers: idempotency() },
    );
    expect(res.status).toBe(422);
  });

  it('a malformed id answers 404, not 500', async () => {
    const res = await browsers.admin.send(
      'put',
      path('/services/not-a-uuid'),
      { ...newService, active: true, archived: false, version: 1 },
      { headers: idempotency() },
    );
    expect(res.status).toBe(404);
  });
});

describe('the permission matrix for services', () => {
  it('organisation admins and the location manager configure services, exceptions and settings', async () => {
    for (const who of ['admin', 'manager'] as const) {
      const created = await browsers[who].send('post', path('/services'), newService, { headers: idempotency() });
      expect(created.status, who).toBe(201);
      expect((await browsers[who].send('get', path('/services'))).status, who).toBe(200);
      expect((await browsers[who].send('get', path('/service-settings'))).status, who).toBe(200);
      const exception = await browsers[who].send(
        'post',
        path('/service-exceptions'),
        { kind: 'close', dateFrom: '2026-12-25', dateTo: '2026-12-25', online: true, counter: true },
        { headers: idempotency() },
      );
      expect(exception.status, who).toBe(201);
    }
  });

  it('host, floor staff and read-only users cannot read or change the configuration (403)', async () => {
    for (const who of ['host', 'floor', 'readOnly'] as const) {
      expect((await browsers[who].send('get', path('/services'))).status, who).toBe(403);
      expect((await browsers[who].send('get', path('/service-settings'))).status, who).toBe(403);
      expect(
        (await browsers[who].send('post', path('/services'), newService, { headers: idempotency() })).status,
        who,
      ).toBe(403);
      const archive = await browsers[who].send(
        'put',
        path(`/services/${service.id}`),
        {
          weekday: 2,
          name: 'Diner',
          startTime: '17:00',
          endTime: '22:00',
          active: true,
          archived: true,
          version: service.version,
        },
        { headers: idempotency() },
      );
      expect(archive.status, who).toBe(403);
    }
  });

  it('every role with reservation.read sees the operational day', async () => {
    for (const who of ['admin', 'manager', 'host', 'floor', 'readOnly'] as const) {
      expect((await browsers[who].send('get', path('/operational-day?businessDate=2026-09-22'))).status, who).toBe(200);
    }
  });

  it('a manager of another location gets 404 for this location, and manages only their own', async () => {
    const other = browsers.otherManager;
    expect((await other.send('get', path('/services'))).status).toBe(404);
    expect((await other.send('get', path('/operational-day'))).status).toBe(404);
    expect((await other.send('post', path('/services'), newService, { headers: idempotency() })).status).toBe(404);
    expect(
      (await other.send('post', path('/services', otherLocation), newService, { headers: idempotency() })).status,
    ).toBe(201);
    // A service of this location addressed through the other location is unknown there.
    const res = await other.send(
      'put',
      path(`/services/${service.id}`, otherLocation),
      {
        weekday: 2,
        name: 'Kaping',
        startTime: '17:00',
        endTime: '22:00',
        active: true,
        archived: false,
        version: service.version,
      },
      { headers: idempotency() },
    );
    expect(res.status).toBe(404);
  });
});
