import type { INestApplication } from '@nestjs/common';
import { PosEventResult } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { deliver, posEnv, posRestaurant, type PosRestaurant, walkIn } from './pos-setup';

// Block B35 — concurrency of the POS walk-in import (B35 acceptance 1): the
// same event delivered several times at once creates exactly one walk-in;
// two different walk-ins for the same free table never share it.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let p: PosRestaurant;
let restoreEnv: () => void;
const clock = new FakeClock(new Date('2026-09-24T17:32:00.000Z'));

beforeAll(async () => {
  restoreEnv = posEnv();
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, maxConnections: 12 });
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  p = await posRestaurant(app, owner, 'pos-conc');
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
  restoreEnv?.();
});

describe('parallel deliveries', () => {
  it('five deliveries of one event at once: one walk-in; the others get its result or are asked to resend', async () => {
    const event = walkIn(clock, { tableRef: 'S1' });
    const answers = await Promise.all(
      Array.from({ length: 5 }, () => deliver(app, clock, p.connection.id, p.secret, event)),
    );
    for (const res of answers) expect([200, 409], JSON.stringify(res.body)).toContain(res.status);
    const ok = answers.filter((res) => res.status === 200).map((res) => PosEventResult.parse(res.body));
    expect(ok.length).toBeGreaterThan(0);
    expect(new Set(ok.map((r) => r.reservationId)).size).toBe(1);
    for (const res of answers.filter((r) => r.status === 409)) {
      expect((res.body as { error: { code: string } }).error.code).toBe('POS_EVENT_IN_PROGRESS');
    }
    const count = await owner.query<{ n: number }>('SELECT count(*)::int AS n FROM reservation WHERE request_id = $1', [
      `pos:${p.connection.id}:${event.eventId}`,
    ]);
    expect(count.rows[0]!.n).toBe(1);
    // Resent afterwards: the first result.
    const again = PosEventResult.parse((await deliver(app, clock, p.connection.id, p.secret, event)).body);
    expect(again).toEqual(ok[0]);
  });

  it('two different walk-ins for the same free table at once: one is seated there, the other waits unassigned', async () => {
    const [first, second] = await Promise.all([
      deliver(app, clock, p.connection.id, p.secret, walkIn(clock, { tableRef: 'S2' })),
      deliver(app, clock, p.connection.id, p.secret, walkIn(clock, { tableRef: 'S2' })),
    ]);
    const results = [first, second].map((res) => {
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return PosEventResult.parse(res.body);
    });
    expect(results.map((r) => r.status).sort()).toEqual(['seated', 'unassigned']);
    expect(results.find((r) => r.status === 'unassigned')!.reason).toBe('table_taken');
    const onS2 = await owner.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM table_assignment WHERE table_id = $1',
      [p.r.s2.id],
    );
    expect(onS2.rows[0]!.n).toBe(1);
  });
});
