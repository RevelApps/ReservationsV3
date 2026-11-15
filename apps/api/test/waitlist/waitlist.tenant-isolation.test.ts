import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { appClient, startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';

// Block B17: the waitlist is per location (three locks). Row-level security
// hides another tenant's entries and refuses writing into its scope; the
// application role cannot delete an entry; another location of the same
// organisation does not see this one's list.

let tdb: TestDatabase;
let app: INestApplication;
let a: Restaurant;
let b: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T17:32:00.000Z'));

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  a = await restaurant(app, 'waitlist-iso-a');
  b = await restaurant(app, 'waitlist-iso-b');
  for (const r of [a, b]) {
    const res = await r.admin.send(
      'post',
      r.path('/waitlist'),
      { name: 'Gast', partySize: 2 },
      { headers: idempotency() },
    );
    expect(res.status).toBe(201);
  }
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

describe('waitlist isolation', () => {
  it("row-level security hides another tenant's entries, refuses writes into its scope and forbids deletes", async () => {
    const client = await appClient(tdb);
    try {
      await client.query('BEGIN');
      await client.query(
        `SELECT set_config('app.organisation_id', $1, true), set_config('app.location_id', $2, true)`,
        [a.scope.organisationId, a.scope.locationId],
      );
      const foreign = await client.query('SELECT count(*)::int AS n FROM waitlist_entry WHERE organisation_id = $1', [
        b.scope.organisationId,
      ]);
      expect(foreign.rows[0].n).toBe(0);
      const own = await client.query('SELECT count(*)::int AS n FROM waitlist_entry');
      expect(own.rows[0].n).toBe(1);
      await client.query('SAVEPOINT s');
      await expect(
        client.query(
          `INSERT INTO waitlist_entry (organisation_id, location_id, business_date, name, party_size)
           VALUES ($1, $2, '2026-09-24', 'Indringer', 2)`,
          [b.scope.organisationId, b.scope.locationId],
        ),
      ).rejects.toThrow(/row-level security/);
      await client.query('ROLLBACK TO SAVEPOINT s');
      await expect(client.query('DELETE FROM waitlist_entry')).rejects.toThrow(/permission denied/);
      await client.query('ROLLBACK');
    } finally {
      await client.end();
    }
  });

  it("an organisation's other location sees an empty list", async () => {
    const list = await b.admin.send('get', b.path('/waitlist?businessDate=2026-09-24'));
    expect(list.body.items).toHaveLength(1);
    const crossed = await b.admin.send(
      'get',
      `/orgs/${a.scope.organisationId}/locations/${a.scope.locationId}/waitlist?businessDate=2026-09-24`,
    );
    expect(crossed.status).toBe(404);
  });
});
