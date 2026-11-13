import type { INestApplication } from '@nestjs/common';
import { Hold } from '@guestit/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Browser, createStaff, errorOf } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from './capacity-setup';

// Block B12: who may change the capacity settings and hold capacity — the
// real guard, sessions and permission matrix (capacity.modify for the
// settings, reservation.create for holds).

let tdb: TestDatabase;
let app: INestApplication;
let r: Restaurant;
let otherLocation: string;
type Who = 'manager' | 'reservations' | 'otherManager' | 'host' | 'floor' | 'readOnly';
const browsers = {} as Record<Who, Browser>;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false });
  r = await restaurant(app, 'capacity-sec');
  otherLocation = (
    await services(app).locations.create(
      { organisationId: r.scope.organisationId },
      { ...onboardingCommand('capacity-sec2').firstLocation, slug: 'other', publicSlug: 'capacity-sec-other' },
      { actorType: 'system', actorId: null },
    )
  ).id;
  const roles: [Who, string, 'location' | 'other'][] = [
    ['manager', 'location_manager', 'location'],
    ['reservations', 'reservation_manager', 'location'],
    ['otherManager', 'location_manager', 'other'],
    ['host', 'host', 'location'],
    ['floor', 'floor_staff', 'location'],
    ['readOnly', 'read_only', 'location'],
  ];
  for (const [who, role, where] of roles) {
    const user = await createStaff(app);
    await grant(
      app,
      user.id,
      { organisationId: r.scope.organisationId, locationId: where === 'location' ? r.scope.locationId : otherLocation },
      role,
    );
    browsers[who] = await signIn(app, user.email);
  }
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

const other = (suffix: string) => `/orgs/${r.scope.organisationId}/locations/${otherLocation}${suffix}`;
let tuesday = 0;
/** A fresh Tuesday per hold, so holds never collide across tests. */
const holdBody = (extra: object = {}) => {
  tuesday += 1;
  const date = new Date(Date.UTC(2026, 8, 22 + 7 * tuesday)).toISOString().slice(0, 10);
  return { date, time: '19:00', partySize: 2, durationMinutes: 90, seatId: r.k1.id, ...extra };
};

describe('authentication and request rules', () => {
  it('without a session the capacity routes answer 401', async () => {
    const anonymous = new Browser(app);
    expect((await anonymous.send('get', r.path('/capacity-settings'))).status).toBe(401);
    expect((await anonymous.send('post', r.path('/holds'), holdBody(), { headers: idempotency() })).status).toBe(401);
  });

  it('a change without the CSRF token is refused (403), without an Idempotency-Key too (400)', async () => {
    const noCsrf = await r.admin.send('post', r.path('/holds'), holdBody(), { csrf: null, headers: idempotency() });
    expect(errorOf(noCsrf).code).toBe('CSRF_INVALID');
    expect((await r.admin.send('post', r.path('/holds'), holdBody())).status).toBe(400);
    expect((await r.admin.send('put', r.path('/capacity-settings'), {})).status).toBe(400);
  });

  it('a body naming a location or an unknown field is refused; a malformed hold id answers 404', async () => {
    const smuggle = await r.admin.send('post', r.path('/holds'), holdBody({ locationId: otherLocation }), {
      headers: idempotency(),
    });
    expect(smuggle.status).toBe(422);
    expect((await r.admin.send('delete', r.path('/holds/nope'), undefined, { headers: idempotency() })).status).toBe(
      404,
    );
  });
});

describe('the permission matrix for capacity', () => {
  it('capacity settings: managers and reservation managers yes; hosts, floor staff and read-only users no (403)', async () => {
    for (const who of ['manager', 'reservations'] as const) {
      const res = await browsers[who].send('get', r.path('/capacity-settings'));
      expect(res.status, who).toBe(200);
      const { locationId: _l, ...body } = res.body;
      const saved = await browsers[who].send('put', r.path('/capacity-settings'), body, { headers: idempotency() });
      expect(saved.status, who).toBe(200);
    }
    for (const who of ['host', 'floor', 'readOnly'] as const) {
      expect((await browsers[who].send('get', r.path('/capacity-settings'))).status, who).toBe(403);
      expect(
        (await browsers[who].send('put', r.path('/capacity-settings'), { version: 0 }, { headers: idempotency() }))
          .status,
        who,
      ).toBe(403);
    }
  });

  it('holds: everyone with reservation.create yes; floor staff and read-only users no (403)', async () => {
    for (const who of ['host', 'reservations', 'manager'] as const) {
      const created = await browsers[who].send('post', r.path('/holds'), holdBody(), { headers: idempotency() });
      expect(created.status, who).toBe(201);
      const hold = Hold.parse(created.body);
      expect(
        (await browsers[who].send('delete', r.path(`/holds/${hold.id}`), undefined, { headers: idempotency() })).status,
        who,
      ).toBe(204);
    }
    const hold = Hold.parse(
      (await r.admin.send('post', r.path('/holds'), holdBody(), { headers: idempotency() })).body,
    );
    for (const who of ['floor', 'readOnly'] as const) {
      expect(
        (await browsers[who].send('post', r.path('/holds'), holdBody(), { headers: idempotency() })).status,
        who,
      ).toBe(403);
      expect(
        (await browsers[who].send('delete', r.path(`/holds/${hold.id}`), undefined, { headers: idempotency() })).status,
        who,
      ).toBe(403);
    }
  });

  it('a manager of another location gets 404 here and cannot hold this location’s tables through their own', async () => {
    const outsider = browsers.otherManager;
    expect((await outsider.send('get', r.path('/capacity-settings'))).status).toBe(404);
    expect((await outsider.send('post', r.path('/holds'), holdBody(), { headers: idempotency() })).status).toBe(404);
    const hold = Hold.parse(
      (await r.admin.send('post', r.path('/holds'), holdBody(), { headers: idempotency() })).body,
    );
    expect(
      (await outsider.send('delete', r.path(`/holds/${hold.id}`), undefined, { headers: idempotency() })).status,
    ).toBe(404);
    // Through their own location: this location's hold and table do not exist there.
    expect(
      (await outsider.send('delete', other(`/holds/${hold.id}`), undefined, { headers: idempotency() })).status,
    ).toBe(404);
    const viaOwn = await outsider.send('post', other('/holds'), holdBody(), { headers: idempotency() });
    expect(viaOwn.status).toBe(422);
  });
});
