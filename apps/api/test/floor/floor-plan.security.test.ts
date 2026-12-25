import type { INestApplication } from '@nestjs/common';
import { FloorPlanPreview, FloorPlanSet, Zone } from '@guestit/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Browser, createStaff, errorOf } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// FEAT-041 (DR-208): who may see and replace the drawn floor plan — the real
// guard, sessions and permission matrix (reservation.read, settings.modify).

let tdb: TestDatabase;
let app: INestApplication;
let org: { organisationId: string; locationId: string };
let otherLocation: string;
type Who = 'admin' | 'manager' | 'reservations' | 'otherManager' | 'host' | 'floor' | 'readOnly';
const browsers = {} as Record<Who, Browser>;

const layout = [
  {
    FloorName: 'Zaal',
    LayoutObjects: [{ Shape: 1, TableName: 'T1', PositionLeft: 10, PositionTop: 10, Width: 100, Height: 100 }],
  },
];
const path = (suffix: string, locationId = org.locationId) =>
  `/orgs/${org.organisationId}/locations/${locationId}${suffix}`;
const PREVIEW = '/floor-plan/import/preview';
const PLAN = '/floor-plan';
const replacing = { layout, fingerprint: 'a'.repeat(64) };
const changes = [
  ['post', PREVIEW, { layout }],
  ['put', PLAN, replacing],
] as const;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false });
  const { onboarding, locations } = services(app);
  org = await onboarding.createOrganisation(onboardingCommand('plan-sec'));
  otherLocation = (
    await locations.create(
      { organisationId: org.organisationId },
      { ...onboardingCommand('plan-sec2').firstLocation, slug: 'other', publicSlug: 'plan-sec-other' },
      { actorType: 'system', actorId: null },
    )
  ).id;
  const roles: [Who, string, 'org' | 'location' | 'other'][] = [
    ['admin', 'organisation_admin', 'org'],
    ['manager', 'location_manager', 'location'],
    ['reservations', 'reservation_manager', 'location'],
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
  const { admin } = browsers;
  const zone = Zone.parse(
    (await admin.send('post', path('/zones'), { name: 'Restaurant' }, { headers: idempotency() })).body,
  );
  const table = { zoneId: zone.id, label: 'T1', seats: 4 };
  expect((await admin.send('post', path('/tables'), table, { headers: idempotency() })).status).toBe(201);
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

describe('authentication and request rules', () => {
  it('without a session every route answers 401', async () => {
    const anonymous = new Browser(app);
    expect((await anonymous.send('get', path(PLAN))).status).toBe(401);
    for (const [method, route, body] of changes) {
      expect((await anonymous.send(method, path(route), body, { headers: idempotency() })).status, route).toBe(401);
    }
  });

  it('without the CSRF token 403, without an Idempotency-Key 400', async () => {
    for (const [method, route, body] of changes) {
      const noCsrf = await browsers.admin.send(method, path(route), body, { csrf: null, headers: idempotency() });
      expect(noCsrf.status, route).toBe(403);
      expect(errorOf(noCsrf).code).toBe('CSRF_INVALID');
      expect((await browsers.admin.send(method, path(route), body)).status, route).toBe(400);
    }
  });

  it('a body that names a location, or a drawing outside the limits, is refused (422)', async () => {
    const { admin } = browsers;
    const smuggle = { layout, locationId: otherLocation };
    expect((await admin.send('post', path(PREVIEW), smuggle, { headers: idempotency() })).status).toBe(422);
    const floors = { layout: Array.from({ length: 31 }, () => layout[0]) };
    expect((await admin.send('post', path(PREVIEW), floors, { headers: idempotency() })).status).toBe(422);
  });
});

describe('the permission matrix', () => {
  it('every role with reservation.read sees the drawing', async () => {
    for (const who of ['admin', 'manager', 'reservations', 'host', 'floor', 'readOnly'] as const) {
      expect((await browsers[who].send('get', path(PLAN))).status, who).toBe(200);
    }
  });

  it('only who may change the settings takes a drawing over', async () => {
    for (const who of ['reservations', 'host', 'floor', 'readOnly'] as const) {
      for (const [method, route, body] of changes) {
        const res = await browsers[who].send(method, path(route), body, { headers: idempotency() });
        expect(res.status, `${who} ${route}`).toBe(403);
      }
    }
    for (const who of ['admin', 'manager'] as const) {
      const send = browsers[who].send.bind(browsers[who]);
      const seen = FloorPlanPreview.parse(
        (await send('post', path(PREVIEW), { layout }, { headers: idempotency() })).body,
      );
      const { fingerprint } = seen;
      const saved = await send('put', path(PLAN), { layout, fingerprint }, { headers: idempotency() });
      expect(saved.status, who).toBe(200);
    }
  });

  it('a manager of another location gets 404 here, and their own location stays without a drawing', async () => {
    const other = browsers.otherManager;
    expect((await other.send('get', path(PLAN))).status).toBe(404);
    for (const [method, route, body] of changes) {
      expect((await other.send(method, path(route), body, { headers: idempotency() })).status, route).toBe(404);
    }
    const own = await other.send('get', path(PLAN, otherLocation));
    expect(FloorPlanSet.parse(own.body).plans).toEqual([]);
  });
});
