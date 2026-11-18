import type { INestApplication } from '@nestjs/common';
import { DEFAULT_WEIGHTS } from '@guestit/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { applyBody, dinner, planFor, reload, wasteful } from './optimizer-setup';

// Block B19: the server decides who plans, applies and configures. Planning
// and applying need table.assign (a Host may; Floor Staff and Read Only may
// not); the configuration needs optimizer.configure (a Location Manager may;
// a Host may not). Every change carries an Idempotency-Key and the CSRF
// token; a refused application moves nothing.

let tdb: TestDatabase;
let app: INestApplication;
let r: Restaurant;
type Who = 'floor' | 'readOnly' | 'host' | 'manager';
const people = {} as Record<Who, Awaited<ReturnType<typeof signIn>>>;
const clock = new FakeClock(new Date('2026-09-24T17:32:00.000Z'));
const DATE = '2026-09-28';

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'optimizer-sec');
  for (const [who, role] of [
    ['floor', 'floor_staff'],
    ['readOnly', 'read_only'],
    ['host', 'host'],
    ['manager', 'location_manager'],
  ] as const) {
    const user = await createStaff(app);
    await grant(app, user.id, r.scope, role);
    people[who] = await signIn(app, user.email);
  }
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

const post = (who: Who, path: string, body: object) =>
  people[who].send('post', r.path(path), body, { headers: idempotency() });

describe('planning and applying need table.assign', () => {
  it.each(['floor', 'readOnly'] as const)('%s: plan and apply are 403, and nothing moves', async (who) => {
    const web = await wasteful(r, DATE, who === 'floor' ? '18:00' : '20:00');
    const plan = await planFor(r, DATE);
    const planned = await post(who, '/assignments/plan', { date: DATE, serviceId: dinner(r, DATE) });
    expect(planned.status).toBe(403);
    expect(errorOf(planned).code).toBe('FORBIDDEN');
    const applied = await post(who, '/assignments/plan/apply', applyBody(plan));
    expect(applied.status).toBe(403);
    expect((await reload(r, web.id)).seatId).toBe(web.seatId);
  });

  it('a Host plans and applies', async () => {
    await wasteful(r, '2026-09-29', '19:00');
    const plan = await planFor(r, '2026-09-29', people.host);
    expect(plan.moves).toHaveLength(1);
    expect((await post('host', '/assignments/plan/apply', applyBody(plan))).status).toBe(200);
  });
});

describe('the configuration needs optimizer.configure', () => {
  it('a Host and Floor Staff may not read or change it; a Location Manager may', async () => {
    for (const who of ['host', 'floor'] as const) {
      expect((await people[who].send('get', r.path('/optimizer/config'))).status).toBe(403);
      const put = await people[who].send(
        'put',
        r.path('/optimizer/config'),
        { overrides: { weights: null, cutoffMinutes: 60 }, version: 0 },
        { headers: idempotency() },
      );
      expect(put.status).toBe(403);
    }
    expect((await people.manager.send('get', r.path('/optimizer/config'))).status).toBe(200);
    const own = await people.manager.send(
      'put',
      r.path('/optimizer/config'),
      { overrides: { weights: { ...DEFAULT_WEIGHTS, seatWaste: 1.5 }, cutoffMinutes: null }, version: 0 },
      { headers: idempotency() },
    );
    expect(own.status, JSON.stringify(own.body)).toBe(200);
  });

  it('an organisation-wide default needs the permission at organisation level', async () => {
    const res = await people.manager.send('get', `/orgs/${r.scope.organisationId}/optimizer/config`);
    expect([403, 404]).toContain(res.status);
    expect((await r.admin.send('get', `/orgs/${r.scope.organisationId}/optimizer/config`)).status).toBe(200);
  });
});

describe('every change needs an Idempotency-Key and the CSRF token', () => {
  it('without the key: 400; without CSRF: 403; signed out: 401', async () => {
    const body = { date: DATE, serviceId: dinner(r, DATE) };
    const noKey = await r.admin.send('post', r.path('/assignments/plan'), body);
    expect(noKey.status).toBe(400);
    expect(errorOf(noKey).code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    const noCsrf = await r.admin.send('post', r.path('/assignments/plan/apply'), body, {
      csrf: null,
      headers: idempotency(),
    });
    expect(noCsrf.status).toBe(403);
    expect(errorOf(noCsrf).code).toBe('CSRF_INVALID');
    const anonymous = await (await import('supertest')).default(app.getHttpServer()).get(r.path('/optimizer/config'));
    expect(anonymous.status).toBe(401);
  });

  it('a malformed plan is refused before anything is read', async () => {
    const res = await post('host', '/assignments/plan/apply', { planId: 'x', moves: [] });
    expect(res.status).toBe(422);
  });
});
