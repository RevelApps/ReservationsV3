import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiError } from '../../src/common/api-error';
import { startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { booking, restaurant, type Restaurant } from '../capacity/capacity-setup';

// Block B13: lifecycle changes under real parallel transactions. Two staff
// members changing one reservation: one wins, the other gets STALE_VERSION.
// A double-submitted request is one reservation. Restoring, reopening a visit
// and moving to a table race fairly with new bookings: never two parties on
// one table.

const WRITERS = 12;
let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
const staff = () => ({ actorType: 'staff' as const, actorId: r.adminId });

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, maxConnections: 16 });
  r = await restaurant(app, 'reservations-race');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

async function race<T>(attempts: Array<() => Promise<T>>): Promise<{ won: T[]; codes: string[] }> {
  const settled = await Promise.allSettled(attempts.map((attempt) => attempt()));
  const won: T[] = [];
  const codes: string[] = [];
  for (const outcome of settled) {
    if (outcome.status === 'fulfilled') won.push(outcome.value);
    else if (outcome.reason instanceof ApiError) codes.push(outcome.reason.code);
    else throw outcome.reason;
  }
  return { won, codes };
}

const times = <T>(n: number, make: (i: number) => T) => Array.from({ length: n }, (_, i) => make(i));

const tablesHeld = async (date: string, tableId: string) =>
  (
    await owner.query(
      `SELECT count(*)::int AS n FROM table_occupancy o JOIN table_assignment a ON a.id = o.assignment_id
         JOIN reservation r ON r.id = a.reservation_id WHERE r.business_date = $1 AND o.table_id = $2`,
      [date, tableId],
    )
  ).rows[0].n as number;

describe('lifecycle races', () => {
  it('two staff members change one reservation with the same version: one wins, the rest get STALE_VERSION', async () => {
    const made = await r.reservations.create(r.scope, booking({ date: '2026-09-22', seatId: r.k1.id }), staff());
    const { won, codes } = await race(
      times(
        WRITERS,
        (i) => () => r.reservations.update(r.scope, made.id, { version: 1, partySize: 1 + (i % 4) }, staff()),
      ),
    );
    expect(won).toHaveLength(1);
    expect(new Set(codes)).toEqual(new Set(['STALE_VERSION']));
    expect((await r.reservations.get(r.scope, made.id)).version).toBe(2);
  });

  it('the same request id submitted many times at once is one reservation', async () => {
    const { won } = await race(
      times(
        WRITERS,
        () => () =>
          r.reservations.create(
            r.scope,
            booking({ date: '2026-09-29', seatId: r.k2.id, requestId: 'double-click' }),
            staff(),
          ),
      ),
    );
    expect(new Set(won.map((w) => w.id)).size).toBe(1);
    expect(won).toHaveLength(WRITERS);
    const { rows } = await owner.query(`SELECT count(*)::int AS n FROM reservation WHERE request_id = 'double-click'`);
    expect(rows[0].n).toBe(1);
  });

  it('restoring a cancellation and new bookings race for its old table: exactly one party holds it', async () => {
    const date = '2026-10-06';
    const made = await r.reservations.create(r.scope, booking({ date, seatId: r.s1.id, partySize: 2 }), staff());
    await r.reservations.cancel(r.scope, made.id, staff());
    const { won } = await race<unknown>([
      () => r.reservations.restore(r.scope, made.id, staff()),
      ...times(
        WRITERS - 1,
        () => () =>
          r.reservations.create(r.scope, booking({ date, seatId: r.s1.id, partySize: 2, time: '19:30' }), staff()),
      ),
    ]);
    expect(won).toHaveLength(1);
    expect(await tablesHeld(date, r.s1.id)).toBe(1);
  });

  it('reopening a finished visit and new bookings race for the freed table: exactly one party holds it', async () => {
    const date = '2026-10-13';
    const made = await r.reservations.create(
      r.scope,
      booking({ date, seatId: r.s2.id, partySize: 2, time: '17:00', durationMinutes: 180 }),
      staff(),
    );
    await r.reservations.setVisit(r.scope, made.id, 'done', staff());
    const { won } = await race<unknown>([
      () => r.reservations.setVisit(r.scope, made.id, 'seated', staff()),
      ...times(
        WRITERS - 1,
        () => () =>
          r.reservations.create(
            r.scope,
            booking({ date, seatId: r.s2.id, partySize: 2, time: '19:00', durationMinutes: 60 }),
            staff(),
          ),
      ),
    ]);
    // Either the reopened visit or one new booking holds 19:00; never both (the exclusion constraint decides).
    expect(won).toHaveLength(1);
  });

  it('many reservations moved onto one free table at once: exactly one gets it', async () => {
    const date = '2026-10-20';
    const parties = [];
    for (let i = 0; i < 6; i += 1) {
      parties.push(
        await r.reservations.create(
          r.scope,
          booking({ date, zoneId: i % 2 ? r.kamer.id : r.serre.id, partySize: 1 }),
          staff(),
        ),
      );
    }
    const { won, codes } = await race(
      parties.map((party) => () => r.reservations.update(r.scope, party.id, { version: 1, seatId: r.k1.id }, staff())),
    );
    expect(won).toHaveLength(1);
    expect(codes.every((c) => c === 'CAPACITY_CHANGED')).toBe(true);
    expect(await tablesHeld(date, r.k1.id)).toBe(1);
  });
});
