import type { INestApplication } from '@nestjs/common';
import { NotificationLog } from '@guestit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';

// Block B22b: the e-mail texts and the notification log follow the permission
// matrix (register DR-74 f, g). Floor Staff and Read Only read the log
// (reservation.read) but not the texts; a Location Manager changes the
// location's texts but not HQ's. Every text change needs an Idempotency-Key
// and the CSRF token. The log never shows an address or a phone number.

let tdb: TestDatabase;
let app: INestApplication;
let r: Restaurant;
type Who = 'floor' | 'readOnly' | 'manager';
const people = {} as Record<Who, Awaited<ReturnType<typeof signIn>>>;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const text = { subject: 'Onderwerp {restaurant}', body: 'Beste {name}', version: 0 };

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'notify-sec');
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
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

const org = (suffix: string) => `/orgs/${r.scope.organisationId}${suffix}`;
const call = (who: Who, method: 'get' | 'put' | 'delete', path: string, body?: object) =>
  method === 'get'
    ? people[who].send('get', path)
    : people[who].send(method, path, body ?? {}, { headers: idempotency() });

describe('permissions', () => {
  it.each(['floor', 'readOnly'] as const)('%s: read the log, not the texts (403)', async (who) => {
    const log = await call(who, 'get', r.path('/notifications'));
    expect(log.status).toBe(200);
    expect(NotificationLog.parse(log.body).items.length).toBeGreaterThan(0);
    for (const [method, path, body] of [
      ['get', r.path('/notification-templates'), undefined],
      ['put', r.path('/notification-templates/confirmation/nl'), text],
      ['delete', r.path('/notification-templates/confirmation/nl'), undefined],
    ] as const) {
      const res = await call(who, method, path, body);
      expect(res.status, `${who} ${method} ${path}`).toBe(403);
      expect(errorOf(res).code).toBe('FORBIDDEN');
    }
    expect([403, 404]).toContain((await call(who, 'get', org('/notification-templates'))).status);
  });

  it('a Location Manager changes the location’s texts but not HQ’s', async () => {
    expect((await call('manager', 'put', r.path('/notification-templates/reminder/en'), text)).status).toBe(200);
    expect((await call('manager', 'delete', r.path('/notification-templates/reminder/en'))).status).toBe(200);
    expect([403, 404]).toContain((await call('manager', 'get', org('/notification-templates'))).status);
    expect([403, 404]).toContain(
      (await call('manager', 'put', org('/notification-templates/reminder/en'), text)).status,
    );
  });
});

describe('every text change needs an Idempotency-Key and the CSRF token', () => {
  it('without the key: 400; without CSRF: 403; signed out: 401', async () => {
    const path = r.path('/notification-templates/confirmation/nl');
    const noKey = await r.admin.send('put', path, text);
    expect(noKey.status).toBe(400);
    expect(errorOf(noKey).code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    const noCsrf = await r.admin.send('put', path, text, { csrf: null, headers: idempotency() });
    expect(noCsrf.status).toBe(403);
    expect(errorOf(noCsrf).code).toBe('CSRF_INVALID');
    const noKeyDelete = await r.admin.send('delete', path, {});
    expect(noKeyDelete.status).toBe(400);
    for (const open of [r.path('/notifications'), r.path('/notification-templates'), org('/notification-templates')]) {
      expect((await request(app.getHttpServer()).get(open)).status, open).toBe(401);
    }
  });
});

describe('no address in the log', () => {
  it('the log shows the recipient masked, never the address or the phone number', async () => {
    const body = JSON.stringify((await r.admin.send('get', r.path('/notifications'))).body);
    expect(body).toContain('g***@e***.nl');
    for (const secret of ['geheim@example.nl', '12345678', '1234 5678']) expect(body).not.toContain(secret);
  });
});
