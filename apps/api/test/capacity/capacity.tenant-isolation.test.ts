import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiError } from '../../src/common/api-error';
import { startTestApp } from '../support/test-app';
import { appClient, startTestDatabase, type TestDatabase } from '../support/test-database';
import { booking, restaurant, type Restaurant } from './capacity-setup';

// Block B12: capacity is per location. Another organisation's bookings never
// count toward this location's limits, its tables and holds cannot be used
// or released from here, and row-level security hides the new tables.

let tdb: TestDatabase;
let app: INestApplication;
let a: Restaurant;
let b: Restaurant;
const actor = (r: Restaurant) => ({ actorType: 'staff' as const, actorId: r.adminId });

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false });
  a = await restaurant(app, 'capacity-iso-a');
  b = await restaurant(app, 'capacity-iso-b');
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

async function refused(promise: Promise<unknown>): Promise<ApiError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ApiError);
  return error as ApiError;
}

describe('capacity is per location', () => {
  it("B's full table and zone do not limit A", async () => {
    await b.capacity.createReservation(b.scope, booking({ seatId: b.k1.id }), actor(b));
    await b.capacity.createReservation(b.scope, booking({ zoneId: b.serre.id }), actor(b));
    await a.capacity.createReservation(a.scope, booking({ seatId: a.k1.id }), actor(a));
    await a.capacity.createReservation(a.scope, booking({ seatId: a.duo.id }), actor(a));
  });

  it("A cannot book or hold B's table, nor book into B's zone", async () => {
    const table = await refused(
      a.capacity.createReservation(a.scope, booking({ seatId: b.k2.id, date: '2026-09-29' }), actor(a)),
    );
    expect(table.details).toContainEqual({ field: 'seatId', code: 'no-table' });
    const zone = await refused(
      a.capacity.createReservation(a.scope, booking({ zoneId: b.kamer.id, date: '2026-09-29' }), actor(a)),
    );
    expect(zone.details).toContainEqual({ field: 'zoneId', code: 'no-zone' });
    const hold = await refused(
      a.capacity.createHold(a.scope, { date: '2026-09-29', time: '19:00', partySize: 2, seatId: b.k2.id }, actor(a)),
    );
    expect(hold.code).toBe('VALIDATION_FAILED');
  });

  it("A cannot release or consume B's hold, nor cancel B's reservation (404 / unknown)", async () => {
    const hold = await b.capacity.createHold(
      b.scope,
      { date: '2026-10-06', time: '19:00', partySize: 2, seatId: b.k2.id },
      actor(b),
    );
    expect((await refused(a.capacity.releaseHold(a.scope, hold.id, actor(a)))).code).toBe('NOT_FOUND');
    const consume = await refused(
      a.capacity.createReservation(
        a.scope,
        booking({ date: '2026-10-06', seatId: a.k2.id, holdId: hold.id }),
        actor(a),
      ),
    );
    expect(consume.details).toContainEqual({ field: 'holdId', code: 'unknown_hold' });
    const reservation = await b.capacity.createReservation(
      b.scope,
      booking({ date: '2026-10-13', seatId: b.k1.id }),
      actor(b),
    );
    expect((await refused(a.capacity.cancelReservation(a.scope, reservation.id, actor(a)))).code).toBe('NOT_FOUND');
  });

  it('row-level security hides another tenant’s reservations, assignments, occupancy, holds and settings', async () => {
    const client = await appClient(tdb);
    try {
      await client.query('BEGIN');
      await client.query(
        `SELECT set_config('app.organisation_id', $1, true), set_config('app.location_id', $2, true)`,
        [a.scope.organisationId, a.scope.locationId],
      );
      for (const table of [
        'reservation',
        'table_assignment',
        'table_occupancy',
        'capacity_hold',
        'capacity_lock',
        'location_capacity_settings',
        'arrival_window',
      ]) {
        const { rows } = await client.query(`SELECT count(*)::int AS n FROM ${table} WHERE organisation_id = $1`, [
          b.scope.organisationId,
        ]);
        expect(rows[0].n, table).toBe(0);
      }
      await expect(
        client.query(
          `INSERT INTO capacity_lock (organisation_id, location_id, service_day, service_ref)
           VALUES ($1, $2, '2026-09-22', '00000000-0000-0000-0000-000000000000')`,
          [b.scope.organisationId, b.scope.locationId],
        ),
      ).rejects.toThrow(/row-level security/);
      await client.query('ROLLBACK');
    } finally {
      await client.end();
    }
  });

  it('the application role cannot delete reservations, assignments or holds', async () => {
    const client = await appClient(tdb);
    try {
      for (const table of ['reservation', 'table_assignment', 'capacity_hold']) {
        const error = await client.query(`DELETE FROM ${table}`).then(
          () => null,
          (e: { code?: string }) => e,
        );
        expect(error?.code, table).toBe('42501');
      }
    } finally {
      await client.end();
    }
  });
});
