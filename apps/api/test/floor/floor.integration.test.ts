import type { INestApplication } from '@nestjs/common';
import { Combination, Floor, Table, TableBlock, Zone, ZoneList } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B10: zones, tables, combinations and table blocks against a real
// database with the production wiring. The combination flow translates the
// prototype test e2e_combinaties (create, members, zone change, rename,
// delete only while unused).

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
const clock = new FakeClock(new Date('2026-09-20T10:00:00.000Z'));
let org: { organisationId: string; locationId: string };
let admin: Awaited<ReturnType<typeof signIn>>;
let adminId: string;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  org = await services(app).onboarding.createOrganisation(onboardingCommand('floor-a'));
  const user = await createStaff(app);
  adminId = user.id;
  await grant(app, user.id, { organisationId: org.organisationId }, 'organisation_admin');
  admin = await signIn(app, user.email);
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

const path = (suffix: string) => `/orgs/${org.organisationId}/locations/${org.locationId}${suffix}`;

async function post<T>(suffix: string, body: object, schema: { parse: (v: unknown) => T }): Promise<T> {
  const res = await admin.send('post', path(suffix), body, { headers: idempotency() });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return schema.parse(res.body);
}
const put = (suffix: string, body: object) => admin.send('put', path(suffix), body, { headers: idempotency() });
const del = (suffix: string) => admin.send('delete', path(suffix), undefined, { headers: idempotency() });

const zoneBody = (zone: Zone, changes: object = {}) => ({
  name: zone.name,
  onlineBookable: zone.onlineBookable,
  priority: zone.priority,
  sortOrder: zone.sortOrder,
  archived: zone.archived,
  version: zone.version,
  ...changes,
});
const tableBody = (table: Table, changes: object = {}) => ({
  zoneId: table.zoneId,
  label: table.label,
  seats: table.seats,
  minParty: table.minParty,
  shape: table.shape,
  priority: table.priority,
  onlineBookable: table.onlineBookable,
  excluded: table.excluded,
  attributes: table.attributes,
  sortOrder: table.sortOrder,
  archived: table.archived,
  version: table.version,
  ...changes,
});
const combinationBody = (combination: Combination, changes: object = {}) => ({
  zoneId: combination.zoneId,
  name: combination.name,
  tableIds: combination.tableIds,
  seats: combination.seats,
  minParty: combination.minParty,
  priority: combination.priority,
  onlineBookable: combination.onlineBookable,
  archived: combination.archived,
  version: combination.version,
  ...changes,
});

async function auditActions(entityId: string): Promise<string[]> {
  const { rows } = await owner.query(
    'SELECT action, actor_id FROM audit_event WHERE entity_id = $1 ORDER BY occurred_at, id',
    [entityId],
  );
  for (const row of rows) expect(row.actor_id).toBe(adminId);
  return rows.map((row: { action: string }) => row.action);
}

let restaurant: Zone;
let terrace: Zone;
const tables: Table[] = [];

describe('zones and tables (TABLE-001, TABLE-002, TABLE-009)', () => {
  it('creates zones with a margin of 0 and tables with shape, attributes and limits', async () => {
    restaurant = await post('/zones', { name: 'Restaurant', priority: 10 }, Zone);
    terrace = await post('/zones', { name: 'Terras', onlineBookable: false, priority: 1 }, Zone);
    expect(restaurant).toMatchObject({ overbookPct: 0, onlineBookable: true, archived: false, version: 1 });
    for (const [label, seats, minParty, shape] of [
      ['T1', 2, 1, 'round'],
      ['T2', 4, 3, 'rectangle'],
      ['T3', 4, 3, 'rectangle'],
      ['T4', 6, 5, 'square'],
    ] as const) {
      tables.push(await post('/tables', { zoneId: restaurant.id, label, seats, minParty, shape }, Table));
    }
    const window = await post(
      '/tables',
      { zoneId: terrace.id, label: 'B1', seats: 2, attributes: ['wheelchair', 'window'], excluded: true },
      Table,
    );
    expect(window).toMatchObject({
      attributes: ['wheelchair', 'window'],
      excluded: true,
      shape: 'rectangle',
      minParty: 1,
    });
    tables.push(window);
    expect(await auditActions(restaurant.id)).toEqual(['floor.zone_created']);
  });

  it('refuses tables that make no sense', async () => {
    const cases: [object, { field: string; code: string }][] = [
      [
        { zoneId: restaurant.id, label: 'X', seats: 2, minParty: 3 },
        { field: 'minParty', code: 'above_seats' },
      ],
      [
        { zoneId: restaurant.id, label: 'X', seats: 2, attributes: ['window', 'window'] },
        { field: 'attributes', code: 'duplicate' },
      ],
      [
        { zoneId: '0192f0a0-0000-7000-8000-000000000001', label: 'X', seats: 2 },
        { field: 'zoneId', code: 'unknown_zone' },
      ],
    ];
    for (const [body, detail] of cases) {
      const res = await admin.send('post', path('/tables'), body, { headers: idempotency() });
      expect(res.status, JSON.stringify(body)).toBe(422);
      expect(errorOf(res).details).toContainEqual(detail);
    }
    const unknownAttribute = await admin.send(
      'post',
      path('/tables'),
      { zoneId: restaurant.id, label: 'X', seats: 2, attributes: ['sea_view'] },
      { headers: idempotency() },
    );
    expect(unknownAttribute.status).toBe(422);
  });

  it('updates a table with the version last read; a stale version is refused', async () => {
    const t1 = tables[0]!;
    const renamed = await put(`/tables/${t1.id}`, tableBody(t1, { label: 'Tafel 1', attributes: ['quiet'] }));
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
    tables[0] = Table.parse(renamed.body);
    expect(tables[0]).toMatchObject({ label: 'Tafel 1', attributes: ['quiet'], version: 2 });
    const stale = await put(`/tables/${t1.id}`, tableBody(t1, { label: 'Oud' }));
    expect(stale.status).toBe(409);
    expect(errorOf(stale).code).toBe('STALE_VERSION');
  });
});

describe('the overbooking margin (CAP-004; acceptance 5)', () => {
  it('accepts whole numbers 0–30 only, through its own endpoint', async () => {
    const ok = await put(`/zones/${restaurant.id}/overbooking`, { overbookPct: 30, version: restaurant.version });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    restaurant = Zone.parse(ok.body);
    expect(restaurant.overbookPct).toBe(30);
    for (const overbookPct of [31, -1, 12.5, '10']) {
      const res = await put(`/zones/${restaurant.id}/overbooking`, { overbookPct, version: restaurant.version });
      expect(res.status, String(overbookPct)).toBe(422);
    }
    const back = await put(`/zones/${restaurant.id}/overbooking`, { overbookPct: 0, version: restaurant.version });
    restaurant = Zone.parse(back.body);
    expect(restaurant).toMatchObject({ overbookPct: 0, version: 3 });
    expect(await auditActions(restaurant.id)).toEqual([
      'floor.zone_created',
      'floor.zone_overbooking_changed',
      'floor.zone_overbooking_changed',
    ]);
  });

  it('the zone PUT cannot change the margin', async () => {
    const res = await put(`/zones/${restaurant.id}`, zoneBody(restaurant, { overbookPct: 20 }));
    expect(res.status).toBe(422);
  });

  it('the database refuses a margin outside 0–30 even without the API', async () => {
    await expect(owner.query('UPDATE zone SET overbook_pct = 31 WHERE id = $1', [restaurant.id])).rejects.toThrow(
      /zone_overbook_pct_check/,
    );
  });
});

describe('combinations (TABLE-003; translation of e2e_combinaties; acceptance 3)', () => {
  let combination: Combination;

  it('creates a combination of tables of one zone, linked only through tableIds', async () => {
    combination = await post(
      '/table-combinations',
      { zoneId: restaurant.id, name: 'Proefcombi', tableIds: [tables[2]!.id, tables[1]!.id], seats: 8, minParty: 5 },
      Combination,
    );
    expect(combination).toMatchObject({ zoneId: restaurant.id, name: 'Proefcombi', seats: 8, minParty: 5, version: 1 });
    expect([...combination.tableIds].sort()).toEqual([tables[1]!.id, tables[2]!.id].sort());
    const { rows } = await owner.query('SELECT table_id FROM combination_table WHERE combination_id = $1', [
      combination.id,
    ]);
    expect(rows).toHaveLength(2);
  });

  it('refuses members from another zone, unknown or repeated tables, and fewer than two', async () => {
    const cases: [object, { field: string; code: string } | null][] = [
      [{ tableIds: [tables[0]!.id, tables[4]!.id] }, { field: 'tableIds.1', code: 'other_zone' }],
      [
        { tableIds: [tables[0]!.id, '0192f0a0-0000-7000-8000-000000000002'] },
        { field: 'tableIds.1', code: 'unknown_table' },
      ],
      [{ tableIds: [tables[0]!.id, tables[0]!.id] }, { field: 'tableIds.1', code: 'duplicate' }],
      [{ tableIds: [tables[0]!.id] }, null],
    ];
    for (const [changes, detail] of cases) {
      const res = await admin.send(
        'post',
        path('/table-combinations'),
        { zoneId: restaurant.id, name: 'Fout', seats: 6, ...changes },
        { headers: idempotency() },
      );
      expect(res.status, JSON.stringify(changes)).toBe(422);
      if (detail) expect(errorOf(res).details).toContainEqual(detail);
    }
  });

  it('a table in a combination cannot change zone (the database agrees)', async () => {
    const member = tables[1]!;
    const res = await put(`/tables/${member.id}`, tableBody(member, { zoneId: terrace.id }));
    expect(res.status).toBe(409);
    expect(errorOf(res).code).toBe('TABLE_IN_COMBINATION');
    await owner.query('BEGIN');
    await expect(
      owner
        .query('UPDATE floor_table SET zone_id = $1 WHERE id = $2', [terrace.id, member.id])
        .then(() => owner.query('COMMIT')),
    ).rejects.toThrow(/combination_table_table_fkey/);
    await owner.query('ROLLBACK').catch(() => undefined);
  });

  it('moves the combination to another zone together with new members from that zone', async () => {
    const t5 = await post('/tables', { zoneId: terrace.id, label: 'B2', seats: 2 }, Table);
    const moved = await put(
      `/table-combinations/${combination.id}`,
      combinationBody(combination, { zoneId: terrace.id, tableIds: [tables[4]!.id, t5.id], seats: 4, minParty: 3 }),
    );
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    const after = Combination.parse(moved.body);
    expect(after).toMatchObject({ zoneId: terrace.id, seats: 4, version: 2 });
    // And back, as the prototype flow does.
    const back = await put(
      `/table-combinations/${combination.id}`,
      combinationBody(after, {
        zoneId: restaurant.id,
        tableIds: [tables[1]!.id, tables[2]!.id],
        seats: 8,
        minParty: 5,
      }),
    );
    combination = Combination.parse(back.body);
    expect(combination).toMatchObject({ zoneId: restaurant.id, version: 3 });
  });

  it('renaming changes only the name; the id and the members stay', async () => {
    const res = await put(
      `/table-combinations/${combination.id}`,
      combinationBody(combination, { name: 'Proef "B" & co' }),
    );
    const renamed = Combination.parse(res.body);
    expect(renamed).toMatchObject({ id: combination.id, name: 'Proef "B" & co' });
    expect(renamed.tableIds).toEqual(combination.tableIds);
    combination = renamed;
  });

  it('the floor model shows the combination occupying all of its tables', async () => {
    const floor = Floor.parse((await admin.send('get', path('/floor'))).body);
    const shown = floor.combinations.find((c) => c.id === combination.id)!;
    expect(shown.tableIds.every((id) => floor.tables.some((t) => t.id === id))).toBe(true);
    expect(shown.tableIds).toHaveLength(2);
  });

  it('an unused combination can be deleted; its member tables stay', async () => {
    const empty = await post(
      '/table-combinations',
      { zoneId: restaurant.id, name: 'Leeg', tableIds: [tables[0]!.id, tables[3]!.id], seats: 8 },
      Combination,
    );
    const res = await del(`/table-combinations/${empty.id}`);
    expect(res.status).toBe(204);
    const { rows } = await owner.query('SELECT count(*)::int AS n FROM combination_table WHERE combination_id = $1', [
      empty.id,
    ]);
    expect(rows[0].n).toBe(0);
    expect(
      (await admin.send('get', path(`/table-combinations?includeArchived=true`))).body.items.map(
        (c: Combination) => c.id,
      ),
    ).not.toContain(empty.id);
    expect(await auditActions(empty.id)).toEqual(['floor.combination_created', 'floor.combination_deleted']);
    expect((await del(`/table-combinations/${empty.id}`)).status).toBe(404);
  });
});

describe('hard delete only without references (PRODUCT-DECISIONS §7; acceptance 1)', () => {
  it('a table in a combination or with a block cannot be deleted (409); an unused one can', async () => {
    const member = await del(`/tables/${tables[1]!.id}`);
    expect(member.status).toBe(409);
    expect(errorOf(member).code).toBe('TABLE_IN_USE');
    const loose = await post('/tables', { zoneId: restaurant.id, label: 'Weg', seats: 2 }, Table);
    expect((await del(`/tables/${loose.id}`)).status).toBe(204);
    expect(await auditActions(loose.id)).toEqual(['floor.table_created', 'floor.table_deleted']);
  });

  it('a zone with tables cannot be deleted; an empty one can', async () => {
    const res = await del(`/zones/${restaurant.id}`);
    expect(res.status).toBe(409);
    expect(errorOf(res).code).toBe('ZONE_IN_USE');
    const empty = await post('/zones', { name: 'Leeg' }, Zone);
    expect((await del(`/zones/${empty.id}`)).status).toBe(204);
  });

  it('the database itself refuses to delete a referenced table or zone', async () => {
    await expect(owner.query('DELETE FROM floor_table WHERE id = $1', [tables[1]!.id])).rejects.toThrow(
      /combination_table_table_fkey/,
    );
    await expect(owner.query('DELETE FROM zone WHERE id = $1', [restaurant.id])).rejects.toThrow(
      /floor_table_zone_fkey/,
    );
  });
});

describe('archiving (acceptance 2)', () => {
  it('an archived table leaves the lists and the floor model; it stays readable and can be restored', async () => {
    const t4 = tables[3]!;
    const res = await put(`/tables/${t4.id}`, tableBody(t4, { archived: true }));
    const archived = Table.parse(res.body);
    expect(archived).toMatchObject({ archived: true, archivedAt: clock.now().toISOString() });
    const list = (await admin.send('get', path('/tables'))).body.items.map((t: Table) => t.id);
    expect(list).not.toContain(t4.id);
    const floor = Floor.parse((await admin.send('get', path('/floor'))).body);
    expect(floor.tables.map((t) => t.id)).not.toContain(t4.id);
    const all = Floor.parse((await admin.send('get', path('/floor?includeArchived=true'))).body);
    expect(all.tables.find((t) => t.id === t4.id)).toMatchObject({ archived: true });
    // An archived table cannot be added to a combination.
    const combo = await admin.send(
      'post',
      path('/table-combinations'),
      { zoneId: restaurant.id, name: 'Met archief', tableIds: [tables[0]!.id, t4.id], seats: 8 },
      { headers: idempotency() },
    );
    expect(errorOf(combo).details).toContainEqual({ field: 'tableIds.1', code: 'table_archived' });
    const restored = Table.parse((await put(`/tables/${t4.id}`, tableBody(archived, { archived: false }))).body);
    expect(restored).toMatchObject({ archived: false, archivedAt: null });
    tables[3] = restored;
    expect(await auditActions(t4.id)).toEqual(['floor.table_created', 'floor.table_archived', 'floor.table_restored']);
  });

  it('an archived zone takes no new tables', async () => {
    const zone = await post('/zones', { name: 'Seizoen' }, Zone);
    const archived = Zone.parse((await put(`/zones/${zone.id}`, zoneBody(zone, { archived: true }))).body);
    expect(archived.archived).toBe(true);
    expect(ZoneList.parse((await admin.send('get', path('/zones'))).body).items.map((z) => z.id)).not.toContain(
      zone.id,
    );
    const res = await admin.send(
      'post',
      path('/tables'),
      { zoneId: zone.id, label: 'S1', seats: 2 },
      { headers: idempotency() },
    );
    expect(errorOf(res).details).toContainEqual({ field: 'zoneId', code: 'zone_archived' });
  });
});

describe('table blocks (TABLE-008, OPT-012; acceptance 4)', () => {
  let block: TableBlock;

  it('blocks a table between two local moments, stored as UTC instants in the location’s zone', async () => {
    block = await post(
      '/table-blocks',
      {
        tableId: tables[2]!.id,
        from: { date: '2026-09-22', time: '17:00' },
        until: { date: '2026-09-22', time: '20:00' },
        reason: 'maintenance',
        note: 'Poot los',
      },
      TableBlock,
    );
    expect(block).toMatchObject({
      startsAt: '2026-09-22T15:00:00.000Z',
      endsAt: '2026-09-22T18:00:00.000Z',
      localFrom: { date: '2026-09-22', time: '17:00' },
      localUntil: { date: '2026-09-22', time: '20:00' },
      reason: 'maintenance',
      note: 'Poot los',
      createdBy: adminId,
    });
  });

  it('refuses an overlapping block of the same table (409), allows a touching one and another table', async () => {
    const overlap = await admin.send(
      'post',
      path('/table-blocks'),
      {
        tableId: tables[2]!.id,
        from: { date: '2026-09-22', time: '19:00' },
        until: { date: '2026-09-22', time: '21:00' },
        reason: 'other',
      },
      { headers: idempotency() },
    );
    expect(overlap.status).toBe(409);
    expect(errorOf(overlap).code).toBe('BLOCK_OVERLAP');
    await post(
      '/table-blocks',
      {
        tableId: tables[2]!.id,
        from: { date: '2026-09-22', time: '20:00' },
        until: { date: '2026-09-22', time: '21:00' },
        reason: 'private_hire',
      },
      TableBlock,
    );
    await post(
      '/table-blocks',
      {
        tableId: tables[0]!.id,
        from: { date: '2026-09-22', time: '19:00' },
        until: { date: '2026-09-23', time: '02:00' },
        reason: 'damaged',
      },
      TableBlock,
    );
  });

  it('a table with a block cannot be deleted', async () => {
    const res = await del(`/tables/${tables[2]!.id}`);
    expect(res.status).toBe(409);
  });

  it('the floor model of that date includes the blocks overlapping it; another date does not', async () => {
    const floor = Floor.parse((await admin.send('get', path('/floor?date=2026-09-22'))).body);
    expect(floor).toMatchObject({ date: '2026-09-22', timeZone: 'Europe/Amsterdam' });
    expect(floor.blocks).toHaveLength(3);
    // The block until 02:00 the next day also shows on the 23rd.
    const next = Floor.parse((await admin.send('get', path('/floor?date=2026-09-23'))).body);
    expect(next.blocks.map((b) => b.reason)).toEqual(['damaged']);
    const later = Floor.parse((await admin.send('get', path('/floor?date=2026-09-24'))).body);
    expect(later.blocks).toEqual([]);
  });

  it('lists blocks from the location’s today by default, or in a range', async () => {
    clock.advance(Date.parse('2026-09-23T12:00:00Z') - clock.now().getTime());
    try {
      const today = await admin.send('get', path('/table-blocks'));
      expect(today.body.items.map((b: TableBlock) => b.reason)).toEqual(['damaged']);
      const range = await admin.send(
        'get',
        path(`/table-blocks?from=2026-09-22&to=2026-09-22&tableId=${tables[2]!.id}`),
      );
      expect(range.body.items).toHaveLength(2);
    } finally {
      clock.advance(Date.parse('2026-09-20T10:00:00Z') - clock.now().getTime());
    }
  });

  it('refuses times around the clock change: non-existent, or ambiguous without an occurrence', async () => {
    const spring = await admin.send(
      'post',
      path('/table-blocks'),
      {
        tableId: tables[3]!.id,
        from: { date: '2026-03-29', time: '02:30' },
        until: { date: '2026-03-29', time: '05:00' },
        reason: 'other',
      },
      { headers: idempotency() },
    );
    expect(spring.status).toBe(422);
    expect(errorOf(spring)).toMatchObject({
      code: 'nonexistent-local-time',
      details: [{ field: 'from', code: 'nonexistent-local-time' }],
    });
    const autumn = await admin.send(
      'post',
      path('/table-blocks'),
      {
        tableId: tables[3]!.id,
        from: { date: '2026-10-25', time: '01:00' },
        until: { date: '2026-10-25', time: '02:30' },
        reason: 'other',
      },
      { headers: idempotency() },
    );
    expect(errorOf(autumn).code).toBe('ambiguous-local-time');
    expect(errorOf(autumn).options).toEqual([
      { occurrence: 'first', at: '2026-10-25T00:30:00.000Z', offsetMinutes: 120 },
      { occurrence: 'second', at: '2026-10-25T01:30:00.000Z', offsetMinutes: 60 },
    ]);
    const chosen = await post(
      '/table-blocks',
      {
        tableId: tables[3]!.id,
        from: { date: '2026-10-25', time: '01:00' },
        until: { date: '2026-10-25', time: '02:30', occurrence: 'second' },
        reason: 'other',
      },
      TableBlock,
    );
    expect(Date.parse(chosen.endsAt) - Date.parse(chosen.startsAt)).toBe(150 * 60_000);
  });

  it('refuses an end before the start', async () => {
    const res = await admin.send(
      'post',
      path('/table-blocks'),
      {
        tableId: tables[3]!.id,
        from: { date: '2026-09-25', time: '20:00' },
        until: { date: '2026-09-25', time: '19:00' },
        reason: 'other',
      },
      { headers: idempotency() },
    );
    expect(errorOf(res).details).toContainEqual({ field: 'until', code: 'not_after_from' });
  });

  it('a block is changed with its version and lifted by DELETE, both audited', async () => {
    const moved = await put(`/table-blocks/${block.id}`, {
      tableId: block.tableId,
      from: { date: '2026-09-22', time: '16:00' },
      until: { date: '2026-09-22', time: '20:00' },
      reason: 'maintenance',
      note: null,
      version: 1,
    });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(TableBlock.parse(moved.body)).toMatchObject({
      startsAt: '2026-09-22T14:00:00.000Z',
      note: null,
      version: 2,
    });
    const stale = await put(`/table-blocks/${block.id}`, {
      tableId: block.tableId,
      from: { date: '2026-09-22', time: '16:00' },
      until: { date: '2026-09-22', time: '20:00' },
      reason: 'maintenance',
      version: 1,
    });
    expect(stale.status).toBe(409);
    expect((await del(`/table-blocks/${block.id}`)).status).toBe(204);
    expect(await auditActions(block.id)).toEqual(['floor.block_created', 'floor.block_updated', 'floor.block_deleted']);
  });
});
