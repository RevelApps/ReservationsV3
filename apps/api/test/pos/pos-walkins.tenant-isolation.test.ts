import type { INestApplication } from '@nestjs/common';
import { PosEventList, PosEventResult } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { deliver, posEnv, posRestaurant, type PosRestaurant, walkIn } from './pos-setup';

// Block B35 — tenant isolation of the POS walk-in import (B35 acceptance 3):
// the connection decides the organisation and location, so an event can never
// create a walk-in in another organisation's location, even when it names a
// table that exists there; another organisation's connections, secrets and
// event log are 404; row-level security keeps the events to their tenant.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let a: PosRestaurant;
let b: PosRestaurant;
let restoreEnv: () => void;
const clock = new FakeClock(new Date('2026-09-24T17:32:00.000Z'));

beforeAll(async () => {
  restoreEnv = posEnv();
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  a = await posRestaurant(app, owner, 'pos-ten-a');
  b = await posRestaurant(app, owner, 'pos-ten-b');
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
  restoreEnv?.();
});

describe('the connection decides the scope (acceptance 3)', () => {
  it('A’s event lands in A’s location on A’s table, though B has a table of the same name', async () => {
    const res = await deliver(app, clock, a.connection.id, a.secret, walkIn(clock, { tableRef: 'K1' }));
    const result = PosEventResult.parse(res.body);
    expect(result.status).toBe('seated');
    const row = await owner.query<{ location_id: string; organisation_id: string; table_id: string }>(
      `SELECT r.location_id, r.organisation_id, a.table_id FROM reservation r
       JOIN table_assignment a ON a.reservation_id = r.id WHERE r.id = $1`,
      [result.reservationId],
    );
    expect(row.rows[0]).toEqual({
      location_id: a.r.scope.locationId,
      organisation_id: a.r.scope.organisationId,
      table_id: a.r.k1.id,
    });
    const inB = await owner.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM reservation WHERE location_id = $1 AND source_detail = 'pos'",
      [b.r.scope.locationId],
    );
    expect(inB.rows[0]!.n).toBe(0);
  });

  it('B’s secret cannot post into A’s connection', async () => {
    expect((await deliver(app, clock, a.connection.id, b.secret, walkIn(clock))).status).toBe(401);
  });

  it('B’s manager cannot read A’s event log or touch A’s connection (404)', async () => {
    expect((await b.manager.send('get', a.r.path('/pos-events'))).status).toBe(404);
    expect((await b.manager.send('get', a.r.path('/pos-connections'))).status).toBe(404);
    const issue = await b.manager.send(
      'post',
      a.r.path(`/pos-connections/${a.connection.id}/secret`),
      { version: a.connection.version },
      { headers: idempotency() },
    );
    expect(issue.status).toBe(404);
    // A’s connection id under B’s own location is not found either.
    const crossed = await b.manager.send(
      'post',
      b.r.path(`/pos-connections/${a.connection.id}/secret`),
      { version: a.connection.version },
      { headers: idempotency() },
    );
    expect(crossed.status).toBe(404);
    // B’s log lists only B’s events.
    await deliver(app, clock, b.connection.id, b.secret, walkIn(clock));
    const log = PosEventList.parse((await b.manager.send('get', b.r.path('/pos-events'))).body);
    expect(log.items.length).toBeGreaterThan(0);
    expect(log.items.every((item) => item.connectionId === b.connection.id)).toBe(true);
  });
});

describe('row-level security', () => {
  it('the application login sees only its tenant context’s events and cannot write into another', async () => {
    const client = new Client({ connectionString: tdb.appUrl });
    await client.connect();
    try {
      await client.query('BEGIN');
      expect((await client.query('SELECT 1 FROM pos_event')).rows).toEqual([]);
      await client.query(`SELECT set_config('app.organisation_id', $1, true)`, [b.r.scope.organisationId]);
      const seen = await client.query('SELECT DISTINCT connection_id FROM pos_event');
      expect(seen.rows).toEqual([{ connection_id: b.connection.id }]);
      await expect(
        client.query(
          `INSERT INTO pos_event (organisation_id, location_id, connection_id, external_event_id, received_at)
           VALUES ($1, $2, $3, 'X', now())`,
          [a.r.scope.organisationId, a.r.scope.locationId, a.connection.id],
        ),
      ).rejects.toThrow(/row-level security/);
    } finally {
      await client.query('ROLLBACK');
      await client.end();
    }
  });

  it('the application cannot delete events', async () => {
    const client = new Client({ connectionString: tdb.appUrl });
    await client.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.organisation_id', $1, true)`, [a.r.scope.organisationId]);
      await expect(client.query('DELETE FROM pos_event')).rejects.toThrow(/permission denied/);
    } finally {
      await client.query('ROLLBACK');
      await client.end();
    }
  });
});
