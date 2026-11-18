import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';

// Block B21b: the server decides who reads predictions and optimizer KPIs.
// prediction.read and report.read: Host, Reservation Manager, Location
// Manager, Organisation Admin and Read Only; Floor Staff have neither.

let tdb: TestDatabase;
let app: INestApplication;
let r: Restaurant;
const people = {} as Record<'floor' | 'host' | 'readOnly', Awaited<ReturnType<typeof signIn>>>;
const PREDICTIONS = '/predictions?date=2026-09-24';
const KPIS = '/reports/optimizer?from=2026-09-01&to=2026-09-30';

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({
    url: tdb.appUrl,
    memberships: false,
    clock: new FakeClock(new Date('2026-09-24T10:00:00Z')),
  });
  r = await restaurant(app, 'pred-sec');
  for (const [who, role] of [
    ['floor', 'floor_staff'],
    ['host', 'host'],
    ['readOnly', 'read_only'],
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

describe('prediction and KPI permissions', () => {
  it('Floor Staff (no prediction.read, no report.read) are refused both', async () => {
    for (const path of [PREDICTIONS, KPIS]) {
      const res = await people.floor.send('get', r.path(path));
      expect(res.status, path).toBe(403);
      expect(errorOf(res).code).toBe('FORBIDDEN');
    }
  });

  it.each(['host', 'readOnly'] as const)('%s reads predictions and the optimizer KPIs', async (who) => {
    expect((await people[who].send('get', r.path(PREDICTIONS))).status).toBe(200);
    expect((await people[who].send('get', r.path(KPIS))).status).toBe(200);
  });

  it('no session is 401', async () => {
    for (const path of [PREDICTIONS, KPIS]) {
      expect((await request(app.getHttpServer()).get(r.path(path))).status, path).toBe(401);
    }
  });
});
