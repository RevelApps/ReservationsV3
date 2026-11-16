import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';

// Block B22c: the HQ routes follow the permission matrix (register DR-75).
// Location memberships of any role are refused the organisation-wide day
// list, week strip and sibling links (403); the sibling change needs an
// Idempotency-Key and the CSRF token; signed out is 401. The combined list
// shows a guest's name, never an e-mail address or a phone number.

let tdb: TestDatabase;
let app: INestApplication;
let r: Restaurant;
type Who = 'floor' | 'readOnly' | 'manager';
const people = {} as Record<Who, Awaited<ReturnType<typeof signIn>>>;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const org = (suffix: string) => `/orgs/${r.scope.organisationId}${suffix}`;
const ROUTES = ['/reservations?businessDate=2026-09-28', '/reservations/week?from=2026-09-28', '/sibling-links'];

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'hq-sec');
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

describe('permissions', () => {
  it.each(['floor', 'readOnly', 'manager'] as const)(
    '%s (a location membership): 403 on every HQ route',
    async (who) => {
      for (const path of ROUTES) {
        const res = await people[who].send('get', org(path));
        expect(res.status, `${who} ${path}`).toBe(403);
        expect(errorOf(res).code).toBe('FORBIDDEN');
      }
      const put = await people[who].send(
        'put',
        org('/sibling-links'),
        { enabled: false, hidden: [], version: 0 },
        { headers: idempotency() },
      );
      expect(put.status).toBe(403);
    },
  );
});

describe('the sibling change needs an Idempotency-Key and the CSRF token', () => {
  it('without the key: 400; without CSRF: 403; signed out: 401', async () => {
    const body = { enabled: false, hidden: [], version: 0 };
    const noKey = await r.admin.send('put', org('/sibling-links'), body);
    expect(noKey.status).toBe(400);
    expect(errorOf(noKey).code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    const noCsrf = await r.admin.send('put', org('/sibling-links'), body, { csrf: null, headers: idempotency() });
    expect(noCsrf.status).toBe(403);
    expect(errorOf(noCsrf).code).toBe('CSRF_INVALID');
    for (const path of ROUTES) expect((await request(app.getHttpServer()).get(org(path))).status, path).toBe(401);
    expect((await request(app.getHttpServer()).put(org('/sibling-links')).send(body)).status).toBe(401);
  });

  it('an unknown field or too many hidden ids is 422', async () => {
    const save = (body: object) => r.admin.send('put', org('/sibling-links'), body, { headers: idempotency() });
    expect((await save({ enabled: true, hidden: [], version: 0, organisationId: r.scope.organisationId })).status).toBe(
      422,
    );
    const many = Array.from({ length: 501 }, (_, i) => `0192f0a0-0000-7000-8000-${String(i).padStart(12, '0')}`);
    expect((await save({ enabled: true, hidden: many, version: 0 })).status).toBe(422);
  });
});

describe('no contact details in the combined list', () => {
  it('shows the guest’s name, never the e-mail address or the phone number', async () => {
    const body = JSON.stringify((await r.admin.send('get', org('/reservations?businessDate=2026-09-28'))).body);
    expect(body).toContain('Geheim Persoon');
    for (const secret of ['geheim@example.nl', '12345678', '1234 5678']) expect(body).not.toContain(secret);
  });
});
