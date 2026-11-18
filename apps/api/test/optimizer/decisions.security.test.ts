import type { INestApplication } from '@nestjs/common';
import type { Reservation } from '@guestit/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { appClient, startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { book, dinner, tableSeat } from './optimizer-setup';

// Block B20: the server decides who sees and acts on suggestions, explanations
// and the decision log. Suggestions and ignoring need table.assign (a Host may;
// Floor Staff and Read Only may not); "why this table" needs reservation.read
// (Floor Staff and Read Only may); the decision log needs audit.read (a
// Location Manager may; a Host may not). The log is append-only: the
// application role may write only the outcome columns, and delete nothing.

let tdb: TestDatabase;
let app: INestApplication;
let r: Restaurant;
type Who = 'floor' | 'readOnly' | 'host' | 'manager';
const people = {} as Record<Who, Awaited<ReturnType<typeof signIn>>>;
const clock = new FakeClock(new Date('2026-09-24T17:32:00.000Z'));
const DATE = '2026-09-28';
let booked: Reservation;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'decisions-sec');
  for (const [who, role] of [
    ['floor', 'floor_staff'],
    ['readOnly', 'read_only'],
    ['host', 'host'],
    ['manager', 'location_manager'],
  ] as const) {
    const user = await createStaff(app);
    await grant(app, user.id, r.scope, role);
    people[who] = await signIn(app, user.email);
  }
  booked = await book(r, { date: DATE, time: '19:00', partySize: 4, seat: tableSeat(r.k1) });
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

const ignoreBody = () => ({
  planId: '00000000-0000-4000-8000-000000000001',
  optimizerVersion: 'b19.1',
  date: DATE,
  serviceId: dinner(r, DATE),
  trigger: 'manual',
  moves: [{ reservationId: booked.id, reservationVersion: booked.version, toSeatId: r.k2.id }],
});

describe('permissions', () => {
  it.each(['floor', 'readOnly'] as const)(
    '%s: suggestions, ignoring and the decision log are 403; why this table is allowed',
    async (who) => {
      const list = await people[who].send('get', r.path(`/assignments/recommendations?date=${DATE}`));
      expect(list.status).toBe(403);
      expect(errorOf(list).code).toBe('FORBIDDEN');
      const ignored = await people[who].send('post', r.path('/assignments/recommendations/ignore'), ignoreBody(), {
        headers: idempotency(),
      });
      expect(ignored.status).toBe(403);
      expect((await people[who].send('get', r.path('/optimizer/decisions?from=2026-09-01&to=2026-09-30'))).status).toBe(
        403,
      );
      expect((await people[who].send('get', r.path(`/assignments/${booked.assignment!.id}/explain`))).status).toBe(200);
    },
  );

  it('a Host sees suggestions and ignores one, but not the decision log', async () => {
    expect((await people.host.send('get', r.path(`/assignments/recommendations?date=${DATE}`))).status).toBe(200);
    const ignored = await people.host.send('post', r.path('/assignments/recommendations/ignore'), ignoreBody(), {
      headers: idempotency(),
    });
    expect(ignored.status, JSON.stringify(ignored.body)).toBe(200);
    expect((await people.host.send('get', r.path('/optimizer/decisions?from=2026-09-01&to=2026-09-30'))).status).toBe(
      403,
    );
  });

  it('a Location Manager reads the decision log', async () => {
    expect(
      (await people.manager.send('get', r.path('/optimizer/decisions?from=2026-09-01&to=2026-09-30'))).status,
    ).toBe(200);
  });

  it('ignoring needs an Idempotency-Key and the CSRF token, and is audited', async () => {
    const noKey = await r.admin.send('post', r.path('/assignments/recommendations/ignore'), ignoreBody());
    expect(noKey.status).toBe(400);
    const noCsrf = await r.admin.send('post', r.path('/assignments/recommendations/ignore'), ignoreBody(), {
      csrf: null,
      headers: idempotency(),
    });
    expect(noCsrf.status).toBe(403);
    expect(errorOf(noCsrf).code).toBe('CSRF_INVALID');
    const client = await appClient(tdb);
    try {
      await client.query('BEGIN');
      await client.query(
        `SELECT set_config('app.organisation_id', $1, true), set_config('app.location_id', $2, true)`,
        [r.scope.organisationId, r.scope.locationId],
      );
      const { rows } = await client.query(
        `SELECT count(*)::int AS n FROM audit_event WHERE action = 'optimizer.recommendation_ignored'`,
      );
      expect(rows[0].n).toBeGreaterThanOrEqual(1);
      await client.query('ROLLBACK');
    } finally {
      await client.end();
    }
  });
});

describe('the decision log is append-only', () => {
  it('the application role may write the outcome only, and may delete nothing', async () => {
    const client = await appClient(tdb);
    try {
      await client.query('BEGIN');
      await client.query(
        `SELECT set_config('app.organisation_id', $1, true), set_config('app.location_id', $2, true)`,
        [r.scope.organisationId, r.scope.locationId],
      );
      const outcome = await client.query(
        `UPDATE optimizer_decision SET actual_arrival_at = now() WHERE reservation_id = $1`,
        [booked.id],
      );
      expect(outcome.rowCount).toBeGreaterThanOrEqual(1);
      await client.query('SAVEPOINT s');
      await expect(
        client.query(`UPDATE optimizer_decision SET trigger = 'manual' WHERE reservation_id = $1`, [booked.id]),
      ).rejects.toThrow(/permission denied/);
      await client.query('ROLLBACK TO SAVEPOINT s');
      await expect(
        client.query(`DELETE FROM optimizer_decision WHERE reservation_id = $1`, [booked.id]),
      ).rejects.toThrow(/permission denied/);
      await client.query('ROLLBACK');
    } finally {
      await client.end();
    }
  });
});
