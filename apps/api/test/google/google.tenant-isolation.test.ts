import type { INestApplication } from '@nestjs/common';
import { GoogleIntegration } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { guestClient, publicBooking, staffApi } from '../experiences/experiences-setup';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B33 — Google Reservations never cross a tenant (FEAT-009 § 6.7;
// CLAUDE.md § 7, three locks): another organisation's Google page, change,
// check and channel report are 404; pausing one location never touches
// another; row-level security keeps google_integration to the tenant context.

let tdb: TestDatabase;
let app: INestApplication;
let a: Restaurant;
let b: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  process.env.PUBLIC_BOOKING_BASE_URL = 'https://reserve.test.invalid/';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  a = await restaurant(app, 'ggl-iso-a');
  b = await restaurant(app, 'ggl-iso-b');
  const res = await staffApi(a)('patch', a.path('/integrations/google'), {
    version: 0,
    state: 'paused',
    location: { matchName: 'Alleen A' },
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}, 180_000);

afterAll(async () => {
  delete process.env.TRUST_PROXY;
  delete process.env.PUBLIC_BOOKING_BASE_URL;
  await app?.close();
  await tdb?.stop();
});

describe('Google Reservations tenant isolation', () => {
  it("another organisation's Google routes are 404 and change nothing", async () => {
    const asB = staffApi(b);
    expect((await asB('get', a.path('/integrations/google'))).status).toBe(404);
    expect((await asB('patch', a.path('/integrations/google'), { version: 1, state: 'active' })).status).toBe(404);
    expect((await asB('post', a.path('/integrations/google/reachability'), {})).status).toBe(404);
    expect((await asB('get', a.path('/reports/channels?source=google&from=2026-09-01&to=2026-09-30'))).status).toBe(
      404,
    );
    // A's location id under B's organisation is out of scope as well.
    const mixed = `/orgs/${b.scope.organisationId}/locations/${a.scope.locationId}/integrations/google`;
    expect((await asB('get', mixed)).status).toBe(404);
    const own = GoogleIntegration.parse((await staffApi(a)('get', a.path('/integrations/google'))).body);
    expect(own).toMatchObject({ state: 'paused', version: 1, location: { matchName: 'Alleen A' } });
  });

  it("pausing A leaves B's Google bookings working", async () => {
    const res = await guestClient(app).post(
      '/public/book/pub-ggl-iso-b/reservations',
      publicBooking({ date: '2026-09-26', ref: 'google' }),
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const bGoogle = GoogleIntegration.parse((await staffApi(b)('get', b.path('/integrations/google'))).body);
    expect(bGoogle).toMatchObject({ state: 'active', status: 'connected', location: { matchName: null } });
  });

  it('row-level security: the application login sees only the rows of its own tenant context', async () => {
    const client = new Client({ connectionString: tdb.appUrl });
    await client.connect();
    try {
      await client.query('BEGIN');
      expect((await client.query('SELECT 1 FROM google_integration')).rows).toEqual([]);
      await client.query(`SELECT set_config('app.organisation_id', $1, true)`, [b.scope.organisationId]);
      expect((await client.query('SELECT match_name FROM google_integration')).rows).toEqual([]);
      await expect(
        client.query(`INSERT INTO google_integration (organisation_id, location_id, state) VALUES ($1, $2, 'off')`, [
          a.scope.organisationId,
          a.scope.locationId,
        ]),
      ).rejects.toThrow(/row-level security/);
    } finally {
      await client.query('ROLLBACK');
      await client.end();
    }
  });
});
