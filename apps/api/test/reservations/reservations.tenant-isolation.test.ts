import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiError } from '../../src/common/api-error';
import { startTestApp } from '../support/test-app';
import { appClient, startTestDatabase, type TestDatabase } from '../support/test-database';
import { booking, restaurant, type Restaurant } from '../capacity/capacity-setup';

// Block B13: a reservation exists only in its location. Another tenant's
// reservation cannot be read, changed, cancelled or visited; a guest of
// another organisation cannot be linked; row-level security hides the new
// settings table.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let a: Restaurant;
let b: Restaurant;
const actor = (r: Restaurant) => ({ actorType: 'staff' as const, actorId: r.adminId });

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false });
  a = await restaurant(app, 'reservations-iso-a');
  b = await restaurant(app, 'reservations-iso-b');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

async function code(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ApiError);
  return (error as ApiError).code;
}

describe('reservations are per location', () => {
  it("A cannot read, change, cancel, mark, restore or visit B's reservation", async () => {
    const theirs = await b.reservations.create(b.scope, booking({ seatId: b.k1.id }), actor(b));
    const me = actor(a);
    expect(await code(a.reservations.get(a.scope, theirs.id))).toBe('NOT_FOUND');
    expect(await code(a.reservations.update(a.scope, theirs.id, { version: 1, partySize: 2 }, me))).toBe('NOT_FOUND');
    expect(await code(a.reservations.cancel(a.scope, theirs.id, me))).toBe('NOT_FOUND');
    expect(await code(a.reservations.markNoShow(a.scope, theirs.id, me))).toBe('NOT_FOUND');
    expect(await code(a.reservations.restore(a.scope, theirs.id, me))).toBe('NOT_FOUND');
    expect(await code(a.reservations.setVisit(a.scope, theirs.id, 'arrived', me))).toBe('NOT_FOUND');
    expect((await b.reservations.get(b.scope, theirs.id)).version).toBe(1);
  });

  it("A's staff acting in B's scope is out of scope (NOT_FOUND)", async () => {
    expect(await code(a.reservations.create(b.scope, booking({ seatId: b.k2.id }), actor(a)))).toBe('NOT_FOUND');
  });

  it("A cannot link B's guest", async () => {
    const { rows } = await owner.query(`INSERT INTO guest (organisation_id, name) VALUES ($1, 'B gast') RETURNING id`, [
      b.scope.organisationId,
    ]);
    const error = await a.reservations
      .create(a.scope, booking({ date: '2026-09-29', seatId: a.k1.id, guestId: rows[0].id }), actor(a))
      .catch((e: ApiError) => e);
    expect(error).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ field: 'guestId', code: 'unknown_guest' }] });
  });

  it("row-level security hides B's reservation settings and refuses writing them", async () => {
    await owner.query(
      `INSERT INTO location_reservation_settings (organisation_id, location_id, online_max_party) VALUES ($1, $2, 6)`,
      [b.scope.organisationId, b.scope.locationId],
    );
    const client = await appClient(tdb);
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.organisation_id', $1, true)`, [a.scope.organisationId]);
      const { rows } = await client.query('SELECT count(*)::int AS n FROM location_reservation_settings');
      expect(rows[0].n).toBe(0);
      await expect(
        client.query(`INSERT INTO location_reservation_settings (organisation_id, location_id) VALUES ($1, $2)`, [
          b.scope.organisationId,
          b.scope.locationId,
        ]),
      ).rejects.toThrow(/row-level security/);
      await client.query('ROLLBACK');
      const deleted = await client.query('DELETE FROM location_reservation_settings').then(
        () => null,
        (e: { code?: string }) => e,
      );
      expect(deleted?.code).toBe('42501');
    } finally {
      await client.end();
    }
  });
});
