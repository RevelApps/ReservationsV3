import type { INestApplication } from '@nestjs/common';
import { FloorPlanPreview, FloorPlanSet, Table, type TillLayout, Zone } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// FEAT-041 (DR-208): a drawing of the till becomes the floor plan of a
// location — overview first, then saving — and changes nothing else.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let org: { organisationId: string; locationId: string };
let admin: Awaited<ReturnType<typeof signIn>>;
let host: Awaited<ReturnType<typeof signIn>>;
const tables = new Map<string, Table>();

const path = (suffix: string) => `/orgs/${org.organisationId}/locations/${org.locationId}${suffix}`;
const post = (suffix: string, body: object) => admin.send('post', path(suffix), body, { headers: idempotency() });
const put = (suffix: string, body: object, who = admin) =>
  who.send('put', path(suffix), body, { headers: idempotency() });

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false });
  org = await services(app).onboarding.createOrganisation(onboardingCommand('floor-plan-a'));
  const user = await createStaff(app);
  await grant(app, user.id, { organisationId: org.organisationId }, 'organisation_admin');
  admin = await signIn(app, user.email);
  const second = await createStaff(app);
  await grant(app, second.id, { organisationId: org.organisationId, locationId: org.locationId }, 'host');
  host = await signIn(app, second.email);
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  const zone = Zone.parse((await post('/zones', { name: 'Restaurant' })).body);
  for (const [label, seats] of [
    ['1', 4],
    ['2', 2],
    ['3', 6],
  ] as const) {
    tables.set(label, Table.parse((await post('/tables', { zoneId: zone.id, label, seats })).body));
  }
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

const till = (TableName: string, Shape: number, PositionLeft: number, more: object = {}) => ({
  IdOperationType: 0,
  Shape,
  InteriorShapeType: 0,
  IdRotationSide: 0,
  TableName,
  PositionLeft,
  PositionTop: 100,
  Width: 100,
  Height: 90,
  // A field Book does not know: the server leaves it out.
  Capacity: 99,
  ...more,
});
const layout = [
  {
    IdOperationType: 0,
    FloorName: 'Restaurant',
    DisplayOrder: 1,
    BackgroundType: 2,
    BackgroundData: '#102030',
    LayoutObjects: [
      till('1', 1, 100),
      till('2', 2, 300),
      till('99', 1, 500),
      till('Line1.01', 22, 0, { Width: 900, Height: 30 }),
      till('Rookruimte', 42, 700, { InteriorShapeType: 8 }),
    ],
  },
  { IdOperationType: 0, FloorName: 'Terras', DisplayOrder: 2, BackgroundType: 2, LayoutObjects: [] },
] satisfies TillLayout;

const preview = async (body: object = layout) => {
  const res = await post('/floor-plan/import/preview', { layout: body });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return FloorPlanPreview.parse(res.body);
};
const read = async (who = admin) => FloorPlanSet.parse((await who.send('get', path('/floor-plan'))).body);

describe('without a drawing', () => {
  it('answers no plans, so a screen keeps its tiles', async () => {
    expect(await read(host)).toEqual({
      locationId: org.locationId,
      plans: [],
      unplacedTableIds: [],
      importedAt: null,
    });
  });
});

describe('taking a drawing over', () => {
  it('shows what links and what stays out, and writes nothing', async () => {
    const seen = await preview();
    expect(seen).toMatchObject({
      replaces: false,
      plans: [
        { name: 'Restaurant', linked: 2, objects: 2, pictureLeftOut: false },
        { name: 'Terras', linked: 0, objects: 0, pictureLeftOut: false },
      ],
      tillOnly: [{ label: '99', plan: 'Restaurant', reason: 'not_in_book' }],
      bookOnly: [{ tableId: tables.get('3')!.id, label: '3' }],
    });
    expect((await read()).plans).toEqual([]);
  });

  it('saves the drawing that was shown; seats and tables of Book stay as they were', async () => {
    const { fingerprint } = await preview();
    const res = await put('/floor-plan', { layout, fingerprint });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const saved = await read(host);
    expect(saved).toEqual(FloorPlanSet.parse(res.body));
    expect(saved.unplacedTableIds).toEqual([tables.get('3')!.id]);
    expect(saved.importedAt).not.toBeNull();
    const [room, terrace] = saved.plans;
    expect(room).toMatchObject({ name: 'Restaurant', sortOrder: 0, backgroundColour: '#102030' });
    expect(terrace).toMatchObject({ name: 'Terras', sortOrder: 1, tables: [], objects: [] });
    expect(room!.tables).toEqual([
      { tableId: tables.get('1')!.id, left: 100, top: 100, width: 100, height: 90, shape: 'square', turned: false },
      { tableId: tables.get('2')!.id, left: 300, top: 100, width: 100, height: 90, shape: 'round', turned: false },
    ]);
    expect(room!.objects.map((o) => [o.shape, o.label])).toEqual([
      [22, null],
      [42, 'Rookruimte'],
    ]);
    const after = await admin.send('get', path('/tables'));
    expect((after.body as { items: Table[] }).items).toEqual([...tables.values()]);
    const { rows } = await owner.query(
      `SELECT after_json FROM audit_event WHERE entity_id = $1 AND action = 'floor.plan_replaced'`,
      [org.locationId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].after_json).toEqual({ plans: ['Restaurant', 'Terras'], linked: 2, tillOnly: 1, bookOnly: 1 });
  });

  it('refuses an overview that no longer holds: someone else saved, or a table was renamed', async () => {
    const seen = await preview();
    expect(seen.replaces).toBe(true);
    expect((await put('/floor-plan', { layout, fingerprint: seen.fingerprint })).status).toBe(200);
    const twice = await put('/floor-plan', { layout, fingerprint: seen.fingerprint });
    expect(twice.status).toBe(409);
    expect(errorOf(twice).code).toBe('FLOOR_PLAN_CHANGED');

    const { fingerprint } = await preview();
    const { id, version, zoneId, seats } = tables.get('3')!;
    const renamed = await put(`/tables/${id}`, { zoneId, label: '33', seats, archived: false, version });
    tables.set('3', Table.parse(renamed.body));
    expect((await put('/floor-plan', { layout, fingerprint })).status).toBe(409);
  });

  it('two people saving the same overview at once: one wins', async () => {
    const { fingerprint } = await preview();
    const answers = await Promise.all([1, 2].map(() => put('/floor-plan', { layout, fingerprint })));
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
    expect((await read()).plans).toHaveLength(2);
  });

  it('refuses a file that links no table, or holds too much', async () => {
    const strange = [{ ...layout[0]!, LayoutObjects: [till('nergens', 1, 0)] }];
    const { fingerprint } = await preview(strange);
    const none = await put('/floor-plan', { layout: strange, fingerprint });
    expect(none.status).toBe(422);
    expect(errorOf(none).details).toContainEqual({ field: 'layout', code: 'no_table_linked' });
    expect((await read()).plans).toHaveLength(2);

    const half = { FloorName: 'A', LayoutObjects: Array.from({ length: 300 }, () => ({ ...till('', 25, 0) })) };
    const compact = [half, half].map((floor) => ({
      ...floor,
      LayoutObjects: floor.LayoutObjects.map(({ Shape, PositionLeft, PositionTop, Width, Height }) => ({
        Shape,
        PositionLeft,
        PositionTop,
        Width,
        Height,
      })),
    }));
    const large = await post('/floor-plan/import/preview', { layout: compact });
    expect(large.status).toBe(422);
    expect(errorOf(large).details).toContainEqual({ field: 'layout', code: 'too_many_objects' });
  });
});

describe('a table that changes after the drawing', () => {
  it('archived: off the plan, back on its place when it returns; deleted: gone with its place', async () => {
    const two = tables.get('2')!;
    const change = (table: Table, archived: boolean) =>
      put(`/tables/${table.id}`, {
        zoneId: table.zoneId,
        label: table.label,
        seats: table.seats,
        archived,
        version: table.version,
      });
    const placed = async () => (await read()).plans[0]!.tables.map((t) => t.tableId);
    const archived = Table.parse((await change(two, true)).body);
    expect(await placed()).toEqual([tables.get('1')!.id]);
    expect((await read()).unplacedTableIds).toEqual([tables.get('3')!.id]);
    const back = await change(archived, false);
    expect(back.status).toBe(200);
    expect(await placed()).toEqual([tables.get('1')!.id, two.id]);
    const gone = await admin.send('delete', path(`/tables/${two.id}`), undefined, { headers: idempotency() });
    expect(gone.status).toBe(204);
    expect(await placed()).toEqual([tables.get('1')!.id]);
  });
});

describe('who may do it', () => {
  it('a host sees the drawing but cannot take one over', async () => {
    expect((await host.send('get', path('/floor-plan'))).status).toBe(200);
    const body = { layout, fingerprint: 'a'.repeat(64) };
    expect((await put('/floor-plan', body, host)).status).toBe(403);
    const seen = await host.send('post', path('/floor-plan/import/preview'), { layout }, { headers: idempotency() });
    expect(seen.status).toBe(403);
  });
});
