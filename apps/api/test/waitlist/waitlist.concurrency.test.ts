import type { INestApplication } from '@nestjs/common';
import { LocationSettings } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
  return r.admin.send(
    'post',
    path,
    { name: `Gast ${n}`, partySize: 2, businessDate },
    { headers: idempotency() },
  );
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

  it('the location id in upper and lower case takes the same lock: still never over the maximum', async () => {
    await setMax(3);
    const date = '2026-10-02';
    // Sanity: the API accepts the upper-case spelling of the location.
    const probe = await r.admin.send('get', upperPath(`/waitlist?businessDate=${date}`));
    expect(probe.status, JSON.stringify(probe.body)).toBe(200);
    const answers = await Promise.all(
      Array.from({ length: 10 }, (_, n) =>
        addAt(n % 2 === 0 ? r.path('/waitlist') : upperPath('/waitlist'), date, n),
      ),
    );
    for (const res of answers) expect([201, 409], JSON.stringify(res.body)).toContain(res.status);
    expect(answers.filter((res) => res.status === 201)).toHaveLength(3);
    expect(await openOn(date)).toBe(3);
  });
});
