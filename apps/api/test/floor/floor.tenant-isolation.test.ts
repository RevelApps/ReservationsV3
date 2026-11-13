import type { INestApplication } from '@nestjs/common';
import { Floor, Table, Zone } from '@guestit/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { onboardingCommand, services, startTestApp } from '../support/test-app';
import { appClient, startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B10: the floor of organisation A is invisible to organisation B —
// through every route (404) and in the database (row-level security) — and
// one location's floor is invisible from another location of the same
// organisation (the floor is never shared or inherited).

let tdb: TestDatabase;
let app: INestApplication;
let orgA: { organisationId: string; locationId: string };
let orgB: { organisationId: string; locationId: string };
let secondA: string;
let adminA: Awaited<ReturnType<typeof signIn>>;
let adminB: Awaited<ReturnType<typeof signIn>>;
let zoneA: Zone;
let tableA: Table;
let zoneB: Zone;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false });
  const { onboarding, locations } = services(app);
  orgA = await onboarding.createOrganisation(onboardingCommand('floor-iso-a'));
  orgB = await onboarding.createOrganisation(onboardingCommand('floor-iso-b'));
  secondA = (
    await locations.create(
      { organisationId: orgA.organisationId },
      { ...onboardingCommand('floor-iso-a2').firstLocation, slug: 'second', publicSlug: 'floor-iso-second' },
      { actorType: 'system', actorId: null },
    )
  ).id;
  const a = await createStaff(app);
  const b = await createStaff(app);
  await grant(app, a.id, { organisationId: orgA.organisationId }, 'organisation_admin');
  await grant(app, b.id, { organisationId: orgB.organisationId }, 'organisation_admin');
  adminA = await signIn(app, a.email);
  adminB = await signIn(app, b.email);
  const baseA = `/orgs/${orgA.organisationId}/locations/${orgA.locationId}`;
  zoneA = Zone.parse(
    (await adminA.send('post', `${baseA}/zones`, { name: 'Alleen A' }, { headers: idempotency() })).body,
  );
  tableA = Table.parse(
    (
      await adminA.send(
        'post',
        `${baseA}/tables`,
        { zoneId: zoneA.id, label: 'A1', seats: 2 },
        { headers: idempotency() },
      )
    ).body,
  );
  const baseB = `/orgs/${orgB.organisationId}/locations/${orgB.locationId}`;
  zoneB = Zone.parse((await adminB.send('post', `${baseB}/zones`, { name: 'Van B' }, { headers: idempotency() })).body);
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

describe('another organisation (404, as if it did not exist)', () => {
  it('organisation B cannot read, change or delete A’s floor', async () => {
    const base = `/orgs/${orgA.organisationId}/locations/${orgA.locationId}`;
    for (const suffix of ['/zones', '/tables', '/table-combinations', '/table-blocks', '/floor']) {
      expect((await adminB.send('get', `${base}${suffix}`)).status, suffix).toBe(404);
    }
    expect(
      (await adminB.send('delete', `${base}/tables/${tableA.id}`, undefined, { headers: idempotency() })).status,
    ).toBe(404);
  });

  it('A’s ids through B’s own location are unknown; B cannot put A’s table in a zone, combination or block', async () => {
    const base = `/orgs/${orgB.organisationId}/locations/${orgB.locationId}`;
    expect(
      (await adminB.send('delete', `${base}/tables/${tableA.id}`, undefined, { headers: idempotency() })).status,
    ).toBe(404);
    expect(
      (await adminB.send('delete', `${base}/zones/${zoneA.id}`, undefined, { headers: idempotency() })).status,
    ).toBe(404);
    const table = await adminB.send(
      'post',
      `${base}/tables`,
      { zoneId: zoneA.id, label: 'X', seats: 2 },
      { headers: idempotency() },
    );
    expect(errorOf(table).details).toContainEqual({ field: 'zoneId', code: 'unknown_zone' });
    const own = Table.parse(
      (
        await adminB.send(
          'post',
          `${base}/tables`,
          { zoneId: zoneB.id, label: 'B1', seats: 2 },
          { headers: idempotency() },
        )
      ).body,
    );
    const combo = await adminB.send(
      'post',
      `${base}/table-combinations`,
      { zoneId: zoneB.id, name: 'Kaping', tableIds: [own.id, tableA.id], seats: 4 },
      { headers: idempotency() },
    );
    expect(errorOf(combo).details).toContainEqual({ field: 'tableIds.1', code: 'unknown_table' });
    const floor = Floor.parse((await adminB.send('get', `${base}/floor`)).body);
    expect(floor.tables.map((t) => t.id)).toEqual([own.id]);
  });
});

describe('another location of the same organisation', () => {
  it('the second location sees none of the first location’s floor and cannot use its tables', async () => {
    const base = `/orgs/${orgA.organisationId}/locations/${secondA}`;
    const floor = Floor.parse((await adminA.send('get', `${base}/floor`)).body);
    expect([floor.zones, floor.tables]).toEqual([[], []]);
    const block = await adminA.send(
      'post',
      `${base}/table-blocks`,
      {
        tableId: tableA.id,
        from: { date: '2026-12-01', time: '17:00' },
        until: { date: '2026-12-01', time: '18:00' },
        reason: 'other',
      },
      { headers: idempotency() },
    );
    expect(errorOf(block).details).toContainEqual({ field: 'tableId', code: 'unknown_table' });
  });
});

describe('row-level security in the database', () => {
  it('in organisation B’s context A’s rows do not exist and cannot be written', async () => {
    const client = await appClient(tdb);
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.organisation_id', $1, true)`, [orgB.organisationId]);
      for (const table of ['zone', 'floor_table', 'table_combination', 'combination_table', 'table_block']) {
        const { rows } = await client.query(`SELECT count(*)::int AS n FROM ${table} WHERE organisation_id = $1`, [
          orgA.organisationId,
        ]);
        expect(rows[0].n, table).toBe(0);
      }
      await expect(
        client.query(`INSERT INTO zone (organisation_id, location_id, name) VALUES ($1, $2, 'Ingeschoven')`, [
          orgA.organisationId,
          orgA.locationId,
        ]),
      ).rejects.toThrow(/row-level security/);
      await client.query('ROLLBACK');
      const { rows } = await client.query('SELECT count(*)::int AS n FROM floor_table');
      expect(rows[0].n).toBe(0);
    } finally {
      await client.end();
    }
  });
});
