import type { INestApplication } from '@nestjs/common';
import { Reservation, ReservationResult, PhaseList } from '@guestit/contracts';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';

// Block B22a: settings follow the real permission matrix (DR-73 d 3). Floor
// Staff and Read Only read the phase, attribute and offer lists the
// reservation screens show, but change no setting, offer, phase or attribute; Floor
// Staff set a reservation's phase (reservation.service), Read Only cannot. A
// Location Manager changes the location's settings but not HQ's. Every
// change needs an Idempotency-Key and the CSRF token; the audit keeps no
// personal data.

let tdb: TestDatabase;
let app: INestApplication;
let r: Restaurant;
type Who = 'floor' | 'readOnly' | 'manager';
const people = {} as Record<Who, Awaited<ReturnType<typeof signIn>>>;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
let booked: Reservation;
let phaseId: string;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'settings-sec');
  for (const [who, role] of [
    ['floor', 'floor_staff'],
    ['readOnly', 'read_only'],
    ['manager', 'location_manager'],
  ] as const) {
    const user = await createStaff(app);
    await grant(app, user.id, r.scope, role);
    people[who] = await signIn(app, user.email);
  }
  const res = await r.admin.send(
    'post',
    r.path('/reservations'),
    {
      date: '2026-09-28',
      time: '19:00',
      partySize: 2,
      channel: 'counter',
      seat: { type: 'table', id: r.k1.id },
      guest: { name: 'Geheim Persoon', email: 'geheim@example.nl', phone: '+31 6 1234 5678' },
    },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  booked = ReservationResult.parse(res.body).reservation;
  phaseId = PhaseList.parse((await r.admin.send('get', r.path('/phases'))).body).items[0]!.id;
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

const org = (suffix: string) => `/orgs/${r.scope.organisationId}${suffix}`;
const call = (who: Who, method: 'get' | 'post' | 'put' | 'delete', path: string, body?: object) =>
  method === 'get'
    ? people[who].send('get', path)
    : people[who].send(method, path, body ?? {}, { headers: idempotency() });

const offer = {
  name: 'Aanbod',
  description: 'Omschrijving',
  weekdays: [],
  fromTime: null,
  toTime: null,
  minParty: 1,
  maxParty: null,
  validFrom: null,
  validTo: null,
  active: true,
  online: true,
};

describe('permissions', () => {
  it.each(['floor', 'readOnly'] as const)(
    '%s: reads phases, attributes and offers, changes nothing (403)',
    async (who) => {
      expect((await call(who, 'get', r.path('/phases'))).status).toBe(200);
      expect((await call(who, 'get', r.path('/tags?kind=reservation'))).status).toBe(200);
      // The reservation editor offers the location's offers; HQ's list stays with settings.modify.
      expect((await call(who, 'get', r.path('/offers'))).status).toBe(200);
      expect([403, 404]).toContain((await call(who, 'get', org('/offers'))).status);
      for (const [method, path, body] of [
        ['get', r.path('/settings'), undefined],
        ['put', r.path('/settings'), {}],
        ['post', r.path('/offers'), offer],
        ['post', r.path('/phases'), { stage: 'before', icon: 'star', name: 'X', description: null, active: true }],
        ['put', r.path('/phases/order'), { ids: [phaseId] }],
        ['delete', r.path(`/phases/${phaseId}`), undefined],
        ['post', r.path('/tags'), { kind: 'guest', name: 'X', colour: '#000000', description: null, active: true }],
      ] as const) {
        const res = await call(who, method, path, body);
        expect(res.status, `${who} ${method} ${path}`).toBe(403);
        expect(errorOf(res).code).toBe('FORBIDDEN');
      }
    },
  );

  it('Floor Staff set a phase; Read Only cannot', async () => {
    const denied = await call('readOnly', 'post', r.path(`/reservations/${booked.id}/phase`), {
      phaseId,
      version: booked.version,
    });
    expect(denied.status).toBe(403);
    const set = await call('floor', 'post', r.path(`/reservations/${booked.id}/phase`), {
      phaseId,
      version: booked.version,
    });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    expect(Reservation.parse(set.body).phaseId).toBe(phaseId);
  });

  it('a Location Manager changes the location but not HQ settings or HQ offers', async () => {
    expect((await call('manager', 'get', r.path('/settings'))).status).toBe(200);
    expect((await call('manager', 'post', r.path('/offers'), offer)).status).toBe(201);
    expect([403, 404]).toContain((await call('manager', 'get', org('/settings'))).status);
    expect([403, 404]).toContain((await call('manager', 'post', org('/offers'), offer)).status);
  });
});

describe('every change needs an Idempotency-Key and the CSRF token', () => {
  it('without the key: 400; without CSRF: 403; signed out: 401', async () => {
    const noKey = await r.admin.send('post', r.path('/offers'), offer);
    expect(noKey.status).toBe(400);
    expect(errorOf(noKey).code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    const noCsrf = await r.admin.send('post', r.path('/offers'), offer, { csrf: null, headers: idempotency() });
    expect(noCsrf.status).toBe(403);
    expect(errorOf(noCsrf).code).toBe('CSRF_INVALID');
    expect((await request(app.getHttpServer()).get(r.path('/settings'))).status).toBe(401);
    expect((await request(app.getHttpServer()).get(org('/settings'))).status).toBe(401);
  });
});

describe('no personal data in the audit of a phase change', () => {
  it('the phase audit names ids only', async () => {
    const owner = new Client({ connectionString: tdb.migrationUrl });
    await owner.connect();
    const { rows } = await owner
      .query<{ before_json: unknown; after_json: unknown }>(
        `SELECT before_json, after_json FROM audit_event WHERE action = 'reservation.phase' AND entity_id = $1`,
        [booked.id],
      )
      .finally(() => owner.end());
    expect(rows).toHaveLength(1);
    const text = JSON.stringify(rows);
    for (const secret of ['Geheim', 'geheim@example.nl', '12345678']) expect(text).not.toContain(secret);
  });
});
