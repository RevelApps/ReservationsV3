import type { INestApplication } from '@nestjs/common';
import { ErrorEnvelope } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { applyBody, planFor, reload, tableSeat, wasteful } from './optimizer-setup';

// Block B19 acceptance 2, under real parallel requests: a reservation changed
// while its plan is applied. Either the change wins and the whole
// application fails with STALE_PLAN, or the application wins and the change
// is refused — never both, never a half-applied plan, never two bookings on
// one table. Also: the same plan applied twice at once moves once, and a new
// booking racing for the plan's table leaves exactly one of them on it.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T17:32:00.000Z'));
const code = (res: { body: unknown }) => ErrorEnvelope.parse(res.body).error.code;
const send = (method: 'post' | 'patch', path: string, body: object) =>
  r.admin.send(method, r.path(path), body, { headers: idempotency() });

async function activeAssignments(reservationId: string): Promise<number> {
  const { rows } = await owner.query<{ n: string }>(
    'SELECT count(*) AS n FROM table_assignment WHERE reservation_id = $1 AND active',
    [reservationId],
  );
  return Number(rows[0]!.n);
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
  r = await restaurant(app, 'optimizer-race');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('a reservation changed while its plan is applied (acceptance 2)', () => {
  it('eight rounds: exactly one of the two wins, and the reservation holds one table', async () => {
    for (let round = 0; round < 8; round += 1) {
      const date = `2026-10-${String(5 + round).padStart(2, '0')}`;
      const web = await wasteful(r, date, '19:00');
      const plan = await planFor(r, date);
      expect(plan.moves[0]!.to.id).toBe(r.s1.id);
      const [applied, changed] = await Promise.all([
        send('post', '/assignments/plan/apply', applyBody(plan)),
        send('patch', `/reservations/${web.id}`, { version: web.version, patch: { seat: tableSeat(r.s2) } }),
      ]);
      expect([applied.status, changed.status].sort(), `round ${round}`).toEqual([200, 409]);
      const after = await reload(r, web.id);
      if (applied.status === 200) {
        expect(code(changed)).toBe('STALE_VERSION');
        expect(after.seatId).toBe(r.s1.id);
        expect(after.assignment).toMatchObject({ origin: 'optimizer', state: 'provisional' });
      } else {
        expect(code(applied)).toBe('STALE_PLAN');
        expect(after.seatId).toBe(r.s2.id);
        expect(after.assignment).toMatchObject({ origin: 'staff', state: 'final' });
      }
      expect(await activeAssignments(web.id)).toBe(1);
    }
  });

  it('the same plan applied twice at once moves once', async () => {
    const date = '2026-10-20';
    const web = await wasteful(r, date, '19:00');
    const plan = await planFor(r, date);
    const results = await Promise.all([1, 2].map(() => send('post', '/assignments/plan/apply', applyBody(plan))));
    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    expect(code(results.find((res) => res.status === 409)!)).toBe('STALE_PLAN');
    expect((await reload(r, web.id)).version).toBe(web.version + 1);
    expect(await activeAssignments(web.id)).toBe(1);
  });

  it('a new booking racing for the plan’s table: one of them gets it, never both', async () => {
    for (let round = 0; round < 5; round += 1) {
      const date = `2026-10-${String(21 + round).padStart(2, '0')}`;
      await wasteful(r, date, '19:00');
      const plan = await planFor(r, date);
      const [applied, booked] = await Promise.all([
        send('post', '/assignments/plan/apply', applyBody(plan)),
        send('post', '/reservations', {
          date,
          time: '19:00',
          partySize: 2,
          channel: 'counter',
          seat: tableSeat(r.s1),
        }),
      ]);
      expect(
        [applied.status, booked.status].filter((status) => status < 300),
        `round ${round}`,
      ).toHaveLength(1);
      if (applied.status !== 200) expect(code(applied)).toBe('STALE_PLAN');
      if (booked.status >= 300) expect(code(booked)).toBe('CAPACITY_CHANGED');
      expect(await occupants(r.s1.id, date)).toBe(1);
    }
  });
});
