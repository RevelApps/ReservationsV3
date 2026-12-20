import type { INestApplication } from '@nestjs/common';
import { LocationSettings } from '@guestit/contracts';
import { sql, type Transaction } from 'kysely';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { DB } from '../../src/database/db.generated';
import { WaitlistService } from '../../src/modules/waitlist/waitlist.service';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { errorOf } from '../support/auth-client';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// ZC item 7 — the waitlist maximum under parallel adds: the open entries of a
// business date are counted under a lock per location and date, so adds sent
// at the same moment never go over the limit. The lock key must not depend on
// how the client spells the location id (a UUID in upper case is the same
// location to PostgreSQL).

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T17:32:00.000Z'));

async function setMax(max: number | null): Promise<void> {
  const current = await r.admin.send('get', r.path('/settings'));
  expect(current.status, JSON.stringify(current.body)).toBe(200);
  const { locationId: _l, inherited, ...local } = LocationSettings.parse(current.body);
  const overrides = Object.fromEntries(
    Object.entries(inherited).map(([key, v]) => [key, v.source === 'location' ? v.value : null]),
  );
  const res = await r.admin.send(
    'put',
    r.path('/settings'),
    { ...local, overrides, waitlistMaxParties: max },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  expect(LocationSettings.parse(res.body).waitlistMaxParties).toBe(max);
}

const upperPath = (suffix: string) =>
  `/orgs/${r.scope.organisationId}/locations/${r.scope.locationId!.toUpperCase()}${suffix}`;

function addAt(path: string, businessDate: string, n: number) {
  return r.admin.send('post', path, { name: `Gast ${n}`, partySize: 2, businessDate }, { headers: idempotency() });
}

async function openOn(businessDate: string): Promise<number> {
  const { rows } = await owner.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM waitlist_entry
      WHERE location_id = $1 AND business_date = $2 AND status IN ('waiting', 'offered')`,
    [r.scope.locationId, businessDate],
  );
  return rows[0]!.n;
}

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, maxConnections: 12 });
  r = await restaurant(app, 'waitlist-conc');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('parallel adds against the waitlist maximum (ZC item 7)', () => {
  it('ten adds at once with a maximum of 3: exactly three are added, the others are 409 WAITLIST_FULL', async () => {
    await setMax(3);
    const date = '2026-10-01';
    const answers = await Promise.all(Array.from({ length: 10 }, (_, n) => addAt(r.path('/waitlist'), date, n)));
    for (const res of answers) expect([201, 409], JSON.stringify(res.body)).toContain(res.status);
    expect(answers.filter((res) => res.status === 201)).toHaveLength(3);
    for (const res of answers.filter((a) => a.status === 409)) expect(errorOf(res).code).toBe('WAITLIST_FULL');
    expect(await openOn(date)).toBe(3);
  });

  it('the location id in upper and lower case takes the same lock: the second add waits and finds the list full', async () => {
    // Deterministic overlap (ZC item 7, Codex): add A (lower case) takes the waitlist lock and counts, then
    // is held inside its transaction by a gate lock the test owns. Only then is add B (upper case) sent.
    // With one lock key, B waits on A's lock; without it, B counts the same free place and both are added.
    await setMax(1);
    const date = '2026-10-02';
    // Sanity: the API accepts the upper-case spelling of the location.
    const probe = await r.admin.send('get', upperPath(`/waitlist?businessDate=${date}`));
    expect(probe.status, JSON.stringify(probe.body)).toBe(200);

    const GATE = 7_007_007;
    const service = app.get(WaitlistService);
    type EnsureRoom = (trx: Transaction<DB>, location: string, businessDate: string, max: number) => Promise<void>;
    const target = service as unknown as { ensureRoom: EnsureRoom };
    const original = target.ensureRoom.bind(service);
    let calls = 0;
    let secondCounted = false;
    const spy = vi.spyOn(target, 'ensureRoom').mockImplementation(async (trx, location, businessDate, max) => {
      const first = (calls += 1) === 1;
      await original(trx, location, businessDate, max);
      if (first) await sql`SELECT pg_advisory_xact_lock(${GATE}::bigint)`.execute(trx);
      else secondCounted = true;
    });
    const gate = new Client({ connectionString: tdb.migrationUrl });
    await gate.connect();
    const waitingOn = async (gateLock: boolean): Promise<number> => {
      const { rows } = await owner.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM pg_locks
          WHERE locktype = 'advisory' AND NOT granted AND ${gateLock ? '' : 'NOT'} (classid = 0 AND objid = $1)`,
        [GATE],
      );
      return rows[0]!.n;
    };
    const until = async (done: () => Promise<boolean>, what: string) => {
      for (let i = 0; i < 400; i += 1) {
        if (await done()) return;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      throw new Error(`timed out waiting for ${what}`);
    };
    try {
      await gate.query('SELECT pg_advisory_lock($1::bigint)', [GATE]);
      const a = addAt(r.path('/waitlist'), date, 1);
      // A holds the waitlist lock and has counted 0 open entries; it waits on the gate.
      await until(async () => (await waitingOn(true)) === 1, 'add A at the gate');
      const b = addAt(upperPath('/waitlist'), date, 2);
      // B either waits on A's waitlist lock (one key), or counted already (two keys: the bug).
      await until(async () => secondCounted || (await waitingOn(false)) === 1, 'add B at the waitlist lock');
      await gate.query('SELECT pg_advisory_unlock($1::bigint)', [GATE]);
      const [resA, resB] = await Promise.all([a, b]);
      expect(resA.status, JSON.stringify(resA.body)).toBe(201);
      expect(resB.status, JSON.stringify(resB.body)).toBe(409);
      expect(errorOf(resB).code).toBe('WAITLIST_FULL');
      expect(secondCounted).toBe(false);
      expect(await openOn(date)).toBe(1);
    } finally {
      spy.mockRestore();
      await gate.end();
    }
  });
});
