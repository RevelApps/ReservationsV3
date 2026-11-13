import type { INestApplication } from '@nestjs/common';
import { Table, Zone } from '@guestit/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Browser, createStaff, errorOf } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B10: who may change the floor, the overbooking margin and read the
// floor model — the real guard, sessions and permission matrix
// (settings.modify, capacity.modify, reservation.read; register DR-56).

let tdb: TestDatabase;
let app: INestApplication;
let org: { organisationId: string; locationId: string };
let otherLocation: string;
type Who = 'admin' | 'manager' | 'reservations' | 'otherManager' | 'host' | 'floor' | 'readOnly';
const browsers = {} as Record<Who, Browser>;
let zone: Zone;
let table: Table;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false });
  const { onboarding, locations } = services(app);
  org = await onboarding.createOrganisation(onboardingCommand('floor-sec'));
  otherLocation = (
    await locations.create(
      { organisationId: org.organisationId },
      { ...onboardingCommand('floor-sec2').firstLocation, slug: 'other', publicSlug: 'floor-sec-other' },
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
  zone = Zone.parse(
    (await browsers.admin.send('post', path('/zones'), { name: 'Restaurant' }, { headers: idempotency() })).body,
  );
  table = Table.parse(
    (
      await browsers.admin.send(
        'post',
        path('/tables'),
        { zoneId: zone.id, label: 'T1', seats: 4 },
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

describe('authentication and request rules', () => {
  it('without a session every floor route answers 401', async () => {
    const anonymous = new Browser(app);
    for (const suffix of ['/zones', '/tables', '/table-combinations', '/table-blocks', '/floor']) {
      expect((await anonymous.send('get', path(suffix))).status, suffix).toBe(401);
    }
    expect(
      (await anonymous.send('delete', path(`/tables/${table.id}`), undefined, { headers: idempotency() })).status,
    ).toBe(401);
  });

  it('a change without the CSRF token is refused (403), without an Idempotency-Key too (400) — DELETE included', async () => {
    const noCsrf = await browsers.admin.send(
      'post',
      path('/zones'),
      { name: 'X' },
      { csrf: null, headers: idempotency() },
    );
    expect(noCsrf.status).toBe(403);
    expect(errorOf(noCsrf).code).toBe('CSRF_INVALID');
    expect((await browsers.admin.send('post', path('/zones'), { name: 'X' })).status).toBe(400);
    expect((await browsers.admin.send('delete', path(`/tables/${table.id}`))).status).toBe(400);
  });

  it('a body naming a location is refused; a malformed id answers 404', async () => {
    const smuggle = await browsers.admin.send(
      'post',
      path('/zones'),
      { name: 'X', locationId: otherLocation },
      { headers: idempotency() },
    );
    expect(smuggle.status).toBe(422);
    expect(
      (await browsers.admin.send('delete', path('/tables/nope'), undefined, { headers: idempotency() })).status,
    ).toBe(404);
  });
});

describe('the permission matrix for the floor', () => {
  it('organisation admins and the location manager configure the floor', async () => {
    for (const who of ['admin', 'manager'] as const) {
      const created = await browsers[who].send(
        'post',
        path('/zones'),
        { name: `Zone ${who}` },
        { headers: idempotency() },
      );
      expect(created.status, who).toBe(201);
      expect((await browsers[who].send('get', path('/tables'))).status, who).toBe(200);
    }
  });

  it('reservation managers, hosts, floor staff and read-only users cannot change the floor (403)', async () => {
    for (const who of ['reservations', 'host', 'floor', 'readOnly'] as const) {
      expect((await browsers[who].send('get', path('/zones'))).status, who).toBe(403);
      expect(
        (await browsers[who].send('post', path('/zones'), { name: 'Nee' }, { headers: idempotency() })).status,
        who,
      ).toBe(403);
      expect(
        (await browsers[who].send('delete', path(`/tables/${table.id}`), undefined, { headers: idempotency() })).status,
        who,
      ).toBe(403);
      const block = await browsers[who].send(
        'post',
        path('/table-blocks'),
        {
          tableId: table.id,
          from: { date: '2026-12-01', time: '17:00' },
          until: { date: '2026-12-01', time: '18:00' },
          reason: 'other',
        },
        { headers: idempotency() },
      );
      expect(block.status, who).toBe(403);
    }
  });

  it('the overbooking margin needs capacity.modify: reservation managers yes, hosts no', async () => {
    const current = Zone.parse(
      (await browsers.admin.send('get', path('/zones'))).body.items.find((z: Zone) => z.id === zone.id),
    );
    const byReservations = await browsers.reservations.send(
      'put',
      path(`/zones/${zone.id}/overbooking`),
      { overbookPct: 15, version: current.version },
      { headers: idempotency() },
    );
    expect(byReservations.status, JSON.stringify(byReservations.body)).toBe(200);
    for (const who of ['host', 'floor', 'readOnly'] as const) {
      const res = await browsers[who].send(
        'put',
        path(`/zones/${zone.id}/overbooking`),
        { overbookPct: 20, version: current.version + 1 },
        { headers: idempotency() },
      );
      expect(res.status, who).toBe(403);
    }
  });

  it('every role with reservation.read sees the floor model', async () => {
    for (const who of ['admin', 'manager', 'reservations', 'host', 'floor', 'readOnly'] as const) {
      expect((await browsers[who].send('get', path('/floor'))).status, who).toBe(200);
    }
  });

  it('a manager of another location gets 404 here and cannot reach this location’s tables through their own', async () => {
    const other = browsers.otherManager;
    expect((await other.send('get', path('/floor'))).status).toBe(404);
    expect((await other.send('post', path('/zones'), { name: 'Kaping' }, { headers: idempotency() })).status).toBe(404);
    expect(
      (await other.send('delete', path(`/tables/${table.id}`, otherLocation), undefined, { headers: idempotency() }))
        .status,
    ).toBe(404);
    const block = await other.send(
      'post',
      path('/table-blocks', otherLocation),
      {
        tableId: table.id,
        from: { date: '2026-12-01', time: '17:00' },
        until: { date: '2026-12-01', time: '18:00' },
        reason: 'other',
      },
      { headers: idempotency() },
    );
    expect(block.status).toBe(422);
    expect(errorOf(block).details).toContainEqual({ field: 'tableId', code: 'unknown_table' });
  });
});
