import type { INestApplication } from '@nestjs/common';
import { DecisionPage, type Reservation } from '@guestit/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { appClient, startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { book, dinner, tableSeat } from './optimizer-setup';

// Block B20: suggestions, explanations and the decision log are per location
// (three locks). Another tenant's assignment, reservation or location named
// in this tenant's scope is 404; row-level security keeps another tenant's
// decisions out of reach.

let tdb: TestDatabase;
let app: INestApplication;
let a: Restaurant;
let b: Restaurant;
let foreign: Reservation;
const clock = new FakeClock(new Date('2026-09-24T17:32:00.000Z'));
const DATE = '2026-09-28';

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  a = await restaurant(app, 'decisions-iso-a');
  b = await restaurant(app, 'decisions-iso-b');
  foreign = await book(a, { date: DATE, time: '19:00', partySize: 4, seat: tableSeat(a.k1) });
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

describe('decision isolation', () => {
  it("another tenant's assignment, reservation and location are 404", async () => {
    expect((await b.admin.send('get', b.path(`/assignments/${foreign.assignment!.id}/explain`))).status).toBe(404);
    const ignored = await b.admin.send(
      'post',
      b.path('/assignments/recommendations/ignore'),
      {
        planId: '00000000-0000-4000-8000-000000000001',
        optimizerVersion: 'b19.1',
        date: DATE,
        serviceId: dinner(b, DATE),
        trigger: 'manual',
        moves: [{ reservationId: foreign.id, reservationVersion: foreign.version, toSeatId: b.k2.id }],
      },
      { headers: idempotency() },
    );
    expect(ignored.status).toBe(404);
    const crossed = `/orgs/${a.scope.organisationId}/locations/${a.scope.locationId}`;
    expect((await b.admin.send('get', `${crossed}/assignments/recommendations?date=${DATE}`)).status).toBe(404);
    expect((await b.admin.send('get', `${crossed}/optimizer/decisions?from=2026-09-01&to=2026-09-30`)).status).toBe(
      404,
    );
    const own = DecisionPage.parse(
      (
        await b.admin.send(
          'get',
          b.path(`/optimizer/decisions?from=2026-09-01&to=2026-09-30&reservationId=${foreign.id}`),
        )
      ).body,
    );
    expect(own.items).toEqual([]);
  });

  it("row-level security hides another tenant's decisions and refuses writing them", async () => {
    const client = await appClient(tdb);
    try {
      await client.query('BEGIN');
      await client.query(
        `SELECT set_config('app.organisation_id', $1, true), set_config('app.location_id', $2, true)`,
        [b.scope.organisationId, b.scope.locationId],
      );
      const seen = await client.query('SELECT count(*)::int AS n FROM optimizer_decision WHERE reservation_id = $1', [
        foreign.id,
      ]);
      expect(seen.rows[0].n).toBe(0);
      const outcome = await client.query(
        'UPDATE optimizer_decision SET actual_arrival_at = now() WHERE reservation_id = $1',
        [foreign.id],
      );
      expect(outcome.rowCount).toBe(0);
      await client.query('ROLLBACK');
    } finally {
      await client.end();
    }
  });
});
