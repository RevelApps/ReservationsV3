import type { INestApplication } from '@nestjs/common';
import { type Reservation, ReservationResult } from '@guestit/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { appClient, startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';

// Block B18: assignments and walk-ins are per location (three locks). Another
// tenant's reservation or assignment named in this tenant's scope is 404 —
// valid seats, lock and unlock alike — and row-level security keeps another
// tenant's assignment rows (with their lock) out of reach.

let tdb: TestDatabase;
let app: INestApplication;
let a: Restaurant;
let b: Restaurant;
let foreign: Reservation;
const clock = new FakeClock(new Date('2026-09-24T17:32:00.000Z'));

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  a = await restaurant(app, 'assign-iso-a');
  b = await restaurant(app, 'assign-iso-b');
  const res = await a.admin.send(
    'post',
    a.path('/reservations'),
    { date: '2026-09-28', time: '19:00', partySize: 2, channel: 'counter', seat: { type: 'table', id: a.k1.id } },
    { headers: idempotency() },
  );
  foreign = ReservationResult.parse(res.body).reservation;
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

describe('assignment isolation', () => {
  it("another tenant's reservation and assignment are 404 in this tenant's scope", async () => {
    const post = (path: string, body: object) => b.admin.send('post', b.path(path), body, { headers: idempotency() });
    expect((await post('/assignments/feasible', { reservationId: foreign.id })).status).toBe(404);
    expect((await post(`/assignments/${foreign.assignment!.id}/lock`, { version: foreign.version })).status).toBe(404);
    expect((await post(`/assignments/${foreign.assignment!.id}/unlock`, { version: foreign.version })).status).toBe(
      404,
    );
    const crossed = `/orgs/${a.scope.organisationId}/locations/${a.scope.locationId}`;
    expect((await b.admin.send('get', `${crossed}/walk-ins/options?partySize=2`)).status).toBe(404);
    expect(
      (await b.admin.send('post', `${crossed}/walk-ins`, { partySize: 2 }, { headers: idempotency() })).status,
    ).toBe(404);
    expect((await a.reservations.get(a.scope, foreign.id)).assignment).toMatchObject({ locked: false });
  });

  it("row-level security hides another tenant's assignments and refuses locking them", async () => {
    const client = await appClient(tdb);
    try {
      await client.query('BEGIN');
      await client.query(
        `SELECT set_config('app.organisation_id', $1, true), set_config('app.location_id', $2, true)`,
        [b.scope.organisationId, b.scope.locationId],
      );
      const seen = await client.query('SELECT count(*)::int AS n FROM table_assignment WHERE id = $1', [
        foreign.assignment!.id,
      ]);
      expect(seen.rows[0].n).toBe(0);
      const locked = await client.query(`UPDATE table_assignment SET locked = true, locked_at = now() WHERE id = $1`, [
        foreign.assignment!.id,
      ]);
      expect(locked.rowCount).toBe(0);
      await client.query('ROLLBACK');
    } finally {
      await client.end();
    }
  });
});
