import type { INestApplication } from '@nestjs/common';
import { ErrorEnvelope, Reservation, ReservationResult } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';

// Block B18 acceptance 6: two staff members assign the same table at the same
// moment — one succeeds, the other gets a clean conflict, and the table holds
// one reservation. Also: walk-ins at the door at once never share a table, and
// a lock racing a move leaves either a moved unlocked table or a locked
// unmoved one, never a moved locked one.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
// Thursday 24 September 2026, 19:32 in Amsterdam: inside dinner.
const clock = new FakeClock(new Date('2026-09-24T17:32:00.000Z'));

const send = (method: 'post' | 'patch', path: string, body: object) =>
  r.admin.send(method, r.path(path), body, { headers: idempotency() });

async function zoneBooking(date: string, time: string, partySize = 4): Promise<Reservation> {
  const res = await send('post', '/reservations', {
    date,
    time,
    partySize,
    channel: 'counter',
    seat: { type: 'zone', id: r.kamer.id },
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return ReservationResult.parse(res.body).reservation;
}

async function occupants(tableId: string, date: string): Promise<number> {
  const { rows } = await owner.query<{ n: string }>(
    `SELECT count(*) AS n FROM table_assignment a JOIN reservation r ON r.id = a.reservation_id
      WHERE a.active AND a.table_id = $1 AND r.business_date = $2`,
    [tableId, date],
  );
  return Number(rows[0]!.n);
}

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, maxConnections: 16 });
  r = await restaurant(app, 'assign-race');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('one table, two assignments at once (acceptance 6)', () => {
  it('two staff assign K1 to two overlapping bookings: one 200, one 409 CAPACITY_CHANGED', async () => {
    const date = '2026-09-28';
    const [a, b] = [await zoneBooking(date, '19:00'), await zoneBooking(date, '19:30')];
    const results = await Promise.all(
      [a, b].map((res) =>
        send('patch', `/reservations/${res.id}`, {
          version: res.version,
          patch: { seat: { type: 'table', id: r.k1.id } },
        }),
      ),
    );
    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    expect(ErrorEnvelope.parse(results.find((res) => res.status === 409)!.body).error.code).toBe('CAPACITY_CHANGED');
    expect(await occupants(r.k1.id, date)).toBe(1);
  });

  it('ten rounds in a row: never two bookings on one table', async () => {
    for (let round = 0; round < 10; round += 1) {
      const date = `2026-10-${String(1 + round).padStart(2, '0')}`;
      const bookings = [
        await zoneBooking(date, '18:00', 2),
        await zoneBooking(date, '18:15', 2),
        await zoneBooking(date, '18:30', 2),
      ];
      const statuses = (
        await Promise.all(
          bookings.map((res) =>
            send('patch', `/reservations/${res.id}`, {
              version: res.version,
              patch: { seat: { type: 'table', id: r.k2.id } },
            }),
          ),
        )
      ).map((res) => res.status);
      expect(statuses.filter((status) => status === 200)).toHaveLength(1);
      expect(statuses.filter((status) => status === 409)).toHaveLength(2);
      expect(await occupants(r.k2.id, date)).toBe(1);
    }
  });
});

describe('walk-ins at the door at once', () => {
  it('six parties of two for four free tables: four are seated on different tables, two are refused', async () => {
    const results = await Promise.all(Array.from({ length: 6 }, () => send('post', '/walk-ins', { partySize: 2 })));
    const seated = results
      .filter((res) => res.status === 201)
      .map((res) => ReservationResult.parse(res.body).reservation);
    expect(seated).toHaveLength(4);
    expect(new Set(seated.map((res) => res.seatId)).size).toBe(4);
    for (const refused of results.filter((res) => res.status !== 201)) {
      expect([409, 422]).toContain(refused.status);
    }
  });
});

describe('a lock racing a move', () => {
  it('the table is moved and unlocked, or locked and not moved — never moved while locked', async () => {
    for (let round = 0; round < 5; round += 1) {
      const date = `2026-10-${String(20 + round).padStart(2, '0')}`;
      const created = await send('post', '/reservations', {
        date,
        time: '19:00',
        partySize: 2,
        channel: 'counter',
        seat: { type: 'table', id: r.k1.id },
      });
      const res = ReservationResult.parse(created.body).reservation;
      const [lock, move] = await Promise.all([
        send('post', `/assignments/${res.assignment!.id}/lock`, { version: res.version }),
        send('patch', `/reservations/${res.id}`, {
          version: res.version,
          patch: { seat: { type: 'table', id: r.k2.id } },
        }),
      ]);
      expect([lock.status, move.status].sort()).toEqual([200, 409]);
      const { rows } = await owner.query<{ table_id: string; locked: boolean }>(
        'SELECT table_id, locked FROM table_assignment WHERE reservation_id = $1 AND active',
        [res.id],
      );
      expect(rows).toHaveLength(1);
      if (move.status === 200) expect(rows[0]).toEqual({ table_id: r.k2.id, locked: false });
      else expect(rows[0]).toEqual({ table_id: r.k1.id, locked: true });
    }
  });

  it('never a deadlock: 60 races answer 200 and 409, never 500 (block B26; DR-111 i)', async () => {
    for (let round = 0; round < 60; round += 1) {
      const date = new Date(Date.UTC(2026, 10, 1 + (round % 30))).toISOString().slice(0, 10);
      const created = await send('post', '/reservations', {
        date,
        time: round < 30 ? '17:00' : '21:00',
        partySize: 2,
        channel: 'counter',
        seat: { type: 'table', id: r.k1.id },
      });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      const res = ReservationResult.parse(created.body).reservation;
      const [lock, move] = await Promise.all([
        send('post', `/assignments/${res.assignment!.id}/lock`, { version: res.version }),
        send('patch', `/reservations/${res.id}`, {
          version: res.version,
          patch: { seat: { type: 'table', id: r.k2.id } },
        }),
      ]);
      expect([lock.status, move.status].sort(), `round ${round}`).toEqual([200, 409]);
    }
  }, 120_000);
});
