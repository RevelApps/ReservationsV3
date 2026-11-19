import type { INestApplication } from '@nestjs/common';
import { GoogleIntegration } from '@guestit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { createStaff } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B33 — who may do what with Google Reservations (FEAT-009 § 5 item 2,
// § 6.3, § 6.7; docs/security/AUTHORIZATION-MATRIX.md):
//   - the page and its changes need settings.modify (Location Manager yes;
//     Floor Staff and Read only no); the channel report needs report.read;
//   - a change needs an Idempotency-Key;
//   - the public booking facts carry no partner or listing data.

let tdb: TestDatabase;
let app: INestApplication;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const people = {} as Record<'floor' | 'readOnly' | 'manager', Awaited<ReturnType<typeof signIn>>>;

const send = (who: keyof typeof people, method: 'get' | 'post' | 'patch', path: string, body: object = {}) =>
  method === 'get' ? people[who].send('get', path) : people[who].send(method, path, body, { headers: idempotency() });

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  process.env.PUBLIC_BOOKING_BASE_URL = 'https://reserve.test.invalid/';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'ggl-sec');
  for (const [who, role] of [
    ['floor', 'floor_staff'],
    ['readOnly', 'read_only'],
    ['manager', 'location_manager'],
  ] as const) {
    const user = await createStaff(app);
    await grant(app, user.id, r.scope, role);
    people[who] = await signIn(app, user.email);
  }
}, 180_000);

afterAll(async () => {
  delete process.env.TRUST_PROXY;
  delete process.env.PUBLIC_BOOKING_BASE_URL;
  await app?.close();
  await tdb?.stop();
});

describe('Google Reservations permissions', () => {
  it('the page needs settings.modify', async () => {
    for (const who of ['floor', 'readOnly'] as const) {
      expect((await send(who, 'get', r.path('/integrations/google'))).status, who).toBe(403);
      expect((await send(who, 'patch', r.path('/integrations/google'), { version: 0, state: 'paused' })).status).toBe(
        403,
      );
      expect((await send(who, 'post', r.path('/integrations/google/reachability'))).status).toBe(403);
    }
    expect((await send('manager', 'get', r.path('/integrations/google'))).status).toBe(200);
    const paused = await send('manager', 'patch', r.path('/integrations/google'), { version: 0, state: 'paused' });
    expect(paused.status, JSON.stringify(paused.body)).toBe(200);
    expect(GoogleIntegration.parse(paused.body).state).toBe('paused');
  });

  it('the channel report needs report.read', async () => {
    const path = r.path('/reports/channels?source=google&from=2026-09-01&to=2026-09-30');
    expect((await send('floor', 'get', path)).status).toBe(403);
    expect((await send('manager', 'get', path)).status).toBe(200);
  });

  it('a change without an Idempotency-Key is refused', async () => {
    const res = await people.manager.send('patch', r.path('/integrations/google'), { version: 1, state: 'active' });
    expect(res.status).toBe(400);
  });

  it('the public booking facts carry no listing or partner data', async () => {
    await send('manager', 'patch', r.path('/integrations/google'), {
      version: 1,
      location: { placeId: 'ChIJ2V-Mo_l1nkcRfZixfUq4DAE', matchPhone: '+31 30 999 0000' },
    });
    const res = await request(app.getHttpServer()).get('/public/book/pub-ggl-sec');
    expect(res.status).toBe(200);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('ChIJ2V');
    expect(text).not.toContain('999 0000');
    expect(res.body.google).toBe('paused');
  });
});
