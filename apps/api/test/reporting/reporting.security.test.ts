import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';

// Block B21a: the server decides who reads reports. report.read: Host,
// Reservation Manager, Location Manager, Organisation Admin and Read Only;
// Floor Staff may not. The cross-location report needs report.read at
// organisation scope: a location membership answers 403 (REP-004,
// acceptance 5).

let tdb: TestDatabase;
let app: INestApplication;
let r: Restaurant;
const people = {} as Record<'floor' | 'host' | 'manager' | 'orgReadOnly', Awaited<ReturnType<typeof signIn>>>;
const RANGE = 'from=2026-09-01&to=2026-09-30';

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({
    url: tdb.appUrl,
    memberships: false,
    clock: new FakeClock(new Date('2026-09-24T10:00:00Z')),
  });
  r = await restaurant(app, 'reports-sec');
  for (const [who, role, scope] of [
    ['floor', 'floor_staff', r.scope],
    ['host', 'host', r.scope],
    ['manager', 'location_manager', r.scope],
    ['orgReadOnly', 'read_only', { organisationId: r.scope.organisationId }],
  ] as const) {
    const user = await createStaff(app);
    await grant(app, user.id, scope, role);
    people[who] = await signIn(app, user.email);
  }
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

describe('report permissions', () => {
  it('Floor Staff (no report.read) are refused both reports', async () => {
    const res = await people.floor.send('get', r.path(`/reports/summary?${RANGE}`));
    expect(res.status).toBe(403);
    expect(errorOf(res).code).toBe('FORBIDDEN');
    expect((await people.floor.send('get', `/orgs/${r.scope.organisationId}/reports/summary?${RANGE}`)).status).toBe(
      403,
    );
  });

  it.each(['host', 'manager'] as const)(
    '%s reads the location report, but not the cross-location report (location scope)',
    async (who) => {
      expect((await people[who].send('get', r.path(`/reports/summary?${RANGE}`))).status).toBe(200);
      const crossed = await people[who].send('get', `/orgs/${r.scope.organisationId}/reports/summary?${RANGE}`);
      expect(crossed.status).toBe(403);
    },
  );

  it('an organisation-wide grant with report.read reads the cross-location report', async () => {
    expect(
      (await people.orgReadOnly.send('get', `/orgs/${r.scope.organisationId}/reports/summary?${RANGE}`)).status,
    ).toBe(200);
    expect((await r.admin.send('get', `/orgs/${r.scope.organisationId}/reports/summary?${RANGE}`)).status).toBe(200);
  });

  it('no session is 401', async () => {
    const res = await request(app.getHttpServer()).get(r.path(`/reports/summary?${RANGE}`));
    expect(res.status).toBe(401);
  });
});
