import type { INestApplication } from '@nestjs/common';
import { DEFAULT_WEIGHTS } from '@guestit/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { appClient, startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { applyBody, dinner, planFor, reload, wasteful } from './optimizer-setup';

// Block B19: the optimizer is per location (three locks). Another tenant's
// location, service or reservation named in this tenant's scope is 404; a
// plan never sees another tenant's bookings; row-level security keeps the
// optimizer configuration of another tenant out of reach.

let tdb: TestDatabase;
let app: INestApplication;
let a: Restaurant;
let b: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T17:32:00.000Z'));
const DATE = '2026-09-28';

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  a = await restaurant(app, 'optimizer-iso-a');
  b = await restaurant(app, 'optimizer-iso-b');
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

describe('optimizer isolation', () => {
  it("another tenant's location is 404 for plan, apply and configuration", async () => {
    const web = await wasteful(a, DATE, '19:00');
    const plan = await planFor(a, DATE);
    const crossed = `/orgs/${a.scope.organisationId}/locations/${a.scope.locationId}`;
    const send = (path: string, body: object) =>
      b.admin.send('post', `${crossed}${path}`, body, { headers: idempotency() });
    expect((await send('/assignments/plan', { date: DATE, serviceId: dinner(a, DATE) })).status).toBe(404);
    expect((await send('/assignments/plan/apply', applyBody(plan))).status).toBe(404);
    expect((await b.admin.send('get', `${crossed}/optimizer/config`)).status).toBe(404);
    expect((await b.admin.send('get', `/orgs/${a.scope.organisationId}/optimizer/config`)).status).toBe(404);
    expect((await reload(a, web.id)).seatId).toBe(web.seatId);
  });

  it("another tenant's reservation in this tenant's plan is 404, and nothing moves", async () => {
    const web = await wasteful(a, '2026-09-29', '19:00');
    const plan = await planFor(a, '2026-09-29');
    const own = await planFor(b, '2026-09-29');
    expect(own.moves).toEqual([]);
    const res = await b.admin.send(
      'post',
      b.path('/assignments/plan/apply'),
      { ...applyBody(plan), serviceId: dinner(b, '2026-09-29') },
      { headers: idempotency() },
    );
    expect(res.status).toBe(404);
    expect((await reload(a, web.id)).seatId).toBe(web.seatId);
  });

  it("row-level security hides another tenant's optimizer configuration", async () => {
    const set = await a.admin.send(
      'put',
      `/orgs/${a.scope.organisationId}/optimizer/config`,
      { weights: DEFAULT_WEIGHTS, cutoffMinutes: 60, version: 0 },
      { headers: idempotency() },
    );
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    const client = await appClient(tdb);
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.organisation_id', $1, true)`, [b.scope.organisationId]);
      const { rows } = await client.query('SELECT organisation_id FROM organisation_optimizer_config');
      expect(rows).toEqual([]);
      await expect(
        client.query(`INSERT INTO organisation_optimizer_config (organisation_id, weights) VALUES ($1, '{}'::jsonb)`, [
          a.scope.organisationId,
        ]),
      ).rejects.toThrow(/row-level security/);
      await client.query('ROLLBACK');
    } finally {
      await client.end();
    }
  });
});
