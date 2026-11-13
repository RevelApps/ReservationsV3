import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiError } from '../../src/common/api-error';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { booking, restaurant, type Restaurant } from './capacity-setup';

// Block B12 acceptance 1–3, 6, 7: real parallel transactions against
// PostgreSQL. Each race starts many writers at once on a pool of 16
// connections; exactly the right number wins, every loser gets a clean
// refusal (never a deadlock or a raw database error), and the stored state
// never exceeds a limit.

const WRITERS = 12;
let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-20T10:00:00.000Z'));
const staff = () => ({ actorType: 'staff' as const, actorId: r.adminId });

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, maxConnections: 16 });
  r = await restaurant(app, 'capacity-race');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

/** Runs every attempt at once and splits winners from refusals; anything else fails the test. */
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

async function settings(changes: Record<string, unknown>) {
  const current = (await r.admin.send('get', r.path('/capacity-settings'))).body;
  const { locationId: _l, ...body } = current;
  const res = await r.admin.send(
    'put',
    r.path('/capacity-settings'),
    { ...body, ...changes },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

describe('races for the last capacity', () => {
  it('the last seats of a service: exactly as many parties as the limit allows (acceptance 1)', async () => {
    await settings({ serviceCap: 4 });
    try {
      const date = '2026-09-22';
      const { won, codes } = await race(
        times(
          WRITERS,
          (i) => () =>
            r.capacity.createReservation(
              r.scope,
              booking({
                date,
                partySize: 2,
                zoneId: i % 2 === 0 ? r.kamer.id : r.serre.id,
                time: i % 3 === 0 ? '19:00' : '19:30',
              }),
              staff(),
            ),
        ),
      );
      expect(won).toHaveLength(2);
      expect(new Set(codes)).toEqual(new Set(['CAPACITY_CHANGED']));
      const { rows } = await owner.query(
        `SELECT coalesce(sum(party_size), 0)::int AS guests FROM reservation WHERE business_date = $1 AND booking_status <> 'cancelled'`,
        [date],
      );
      expect(rows[0].guests).toBe(4);
    } finally {
      await settings({ serviceCap: null });
    }
  });

  it('one table, many writers: exactly one wins (acceptance 2)', async () => {
    const { won, codes } = await race(
      times(
        WRITERS,
        (i) => () =>
          r.capacity.createReservation(
            r.scope,
            booking({ date: '2026-09-29', seatId: r.k1.id, time: i % 2 ? '19:00' : '19:45' }),
            staff(),
          ),
      ),
    );
    expect(won).toHaveLength(1);
    expect(new Set(codes)).toEqual(new Set(['CAPACITY_CHANGED']));
  });

  it('a combination and its own tables at once: never both (acceptance 2)', async () => {
    const { won } = await race(
      times(
        WRITERS,
        (i) => () =>
          r.capacity.createReservation(
            r.scope,
            booking({ date: '2026-10-06', partySize: 2, seatId: [r.duo.id, r.s1.id, r.s2.id][i % 3] }),
            staff(),
          ),
      ),
    );
    const seats = won.map((w) => w.seatId).sort();
    // Either the combination alone, or one or both single tables.
    expect(seats.includes(r.duo.id) ? seats : seats.every((s) => s === r.s1.id || s === r.s2.id)).toBeTruthy();
    if (seats.includes(r.duo.id)) expect(seats).toEqual([r.duo.id]);
    else expect(new Set(seats).size).toBe(seats.length);
  });

  it('overlapping services: a dinner stay running into the late service and a late guest race for one table (acceptance 3)', async () => {
    const { won } = await race(
      times(
        WRITERS,
        (i) => () =>
          r.capacity.createReservation(
            r.scope,
            i % 2 === 0
              ? booking({ date: '2026-10-13', seatId: r.k2.id, time: '21:00', durationMinutes: 105 })
              : booking({ date: '2026-10-13', seatId: r.k2.id, time: '22:30', durationMinutes: 90 }),
            staff(),
          ),
      ),
    );
    expect(won).toHaveLength(1);
    const { rows } = await owner.query(
      `SELECT count(*)::int AS n FROM table_occupancy o JOIN table_assignment a ON a.id = o.assignment_id
       JOIN reservation r ON r.id = a.reservation_id WHERE r.business_date = '2026-10-13' AND o.table_id = $1`,
      [r.k2.id],
    );
    expect(rows[0].n).toBe(1);
  });

  it('the last table for two holds: one hold wins, the other is refused (acceptance 7)', async () => {
    const hold = () =>
      r.capacity.createHold(
        r.scope,
        { date: '2026-10-20', time: '19:00', partySize: 4, durationMinutes: 105, seatId: r.duo.id },
        staff(),
      );
    const { won, codes } = await race(times(WRITERS, () => hold));
    expect(won).toHaveLength(1);
    expect(new Set(codes)).toEqual(new Set(['CAPACITY_CHANGED']));
  });

  it('holds and reservations without a table share the zone: never more guests than seats (acceptance 6, 7)', async () => {
    const date = '2026-10-27';
    const { won } = await race<{ id: string }>(
      times(
        WRITERS,
        (i) => () =>
          i % 2 === 0
            ? r.capacity.createHold(
                r.scope,
                { date, time: '19:00', partySize: 2, durationMinutes: 105, zoneId: r.serre.id },
                staff(),
              )
            : r.capacity.createReservation(r.scope, booking({ date, partySize: 2, zoneId: r.serre.id }), staff()),
      ),
    );
    // Serre has 4 seats: two parties of two.
    expect(won).toHaveLength(2);
  });

  it('many writers across days and services settle without a deadlock or a raw database error', async () => {
    const dates = ['2026-11-03', '2026-11-04', '2026-11-05'];
    const { won, codes } = await race(
      times(
        WRITERS * 3,
        (i) => () =>
          r.capacity.createReservation(
            r.scope,
            booking({
              date: dates[i % 3],
              partySize: 2,
              seatId: [r.k1.id, r.k2.id, r.s1.id, r.s2.id][i % 4],
              time: ['18:00', '20:30', '21:45'][i % 3],
            }),
            staff(),
          ),
      ),
    );
    expect(won.length).toBeGreaterThan(0);
    expect(codes.every((code) => code === 'CAPACITY_CHANGED')).toBe(true);
  });
});

describe('the exclusion constraint is the last word (ADR 0003)', () => {
  it('refuses an overlapping occupancy of a physical table written past the service', async () => {
    const date = '2026-11-10';
    const first = await r.capacity.createReservation(
      r.scope,
      booking({ date, seatId: r.s1.id, partySize: 2 }),
      staff(),
    );
    const second = await r.capacity.createReservation(
      r.scope,
      booking({ date, seatId: r.s2.id, partySize: 2 }),
      staff(),
    );
    const { rows } = await owner.query(
      `SELECT reservation_id, id FROM table_assignment WHERE reservation_id = ANY($1::uuid[])`,
      [[first.id, second.id]],
    );
    const assignmentOf = (id: string) => rows.find((row: { reservation_id: string }) => row.reservation_id === id).id;
    // Give the second assignment table S1 for the same time, bypassing the service.
    const error = await owner
      .query(
        `INSERT INTO table_occupancy (assignment_id, table_id, occupied, organisation_id, location_id)
         SELECT $1, table_id, occupied, organisation_id, location_id FROM table_occupancy WHERE assignment_id = $2`,
        [assignmentOf(second.id), assignmentOf(first.id)],
      )
      .then(
        () => null,
        (e: { code?: string; constraint?: string }) => e,
      );
    expect(error).toMatchObject({ code: '23P01', constraint: 'table_occupancy_no_overlap_excl' });
  });
});
