import type { INestApplication } from '@nestjs/common';
import { FloorPlanPreview, FloorPlanSet, Table, Zone } from '@guestit/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { onboardingCommand, services, startTestApp } from '../support/test-app';
import { appClient, startTestDatabase, type TestDatabase } from '../support/test-database';

// FEAT-041 (DR-208): the drawing of organisation A does not exist for
// organisation B, nor for another location of A; and B's file never links to
// a table of A, whatever its name.

let tdb: TestDatabase;
let app: INestApplication;
let orgA: { organisationId: string; locationId: string };
let orgB: { organisationId: string; locationId: string };
let secondA: string;
let adminA: Awaited<ReturnType<typeof signIn>>;
let adminB: Awaited<ReturnType<typeof signIn>>;

const layout = [
  {
    FloorName: 'Zaal',
    LayoutObjects: [
      { Shape: 1, TableName: 'A1', PositionLeft: 10, PositionTop: 10, Width: 90, Height: 90 },
      { Shape: 22, TableName: 'muur', PositionLeft: 0, PositionTop: 0, Width: 300, Height: 20 },
    ],
  },
];
const base = (org: { organisationId: string }, location: string) => `/orgs/${org.organisationId}/locations/${location}`;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false });
  const { onboarding, locations } = services(app);
  orgA = await onboarding.createOrganisation(onboardingCommand('plan-iso-a'));
  orgB = await onboarding.createOrganisation(onboardingCommand('plan-iso-b'));
  secondA = (
    await locations.create(
      { organisationId: orgA.organisationId },
      { ...onboardingCommand('plan-iso-a2').firstLocation, slug: 'second', publicSlug: 'plan-iso-second' },
      { actorType: 'system', actorId: null },
    )
  ).id;
  const a = await createStaff(app);
  const b = await createStaff(app);
  await grant(app, a.id, { organisationId: orgA.organisationId }, 'organisation_admin');
  await grant(app, b.id, { organisationId: orgB.organisationId }, 'organisation_admin');
  adminA = await signIn(app, a.email);
  adminB = await signIn(app, b.email);
  const own = base(orgA, orgA.locationId);
  const send = (method: 'post' | 'put', suffix: string, body: object) =>
    adminA.send(method, `${own}${suffix}`, body, { headers: idempotency() });
  const zone = Zone.parse((await send('post', '/zones', { name: 'Van A' })).body);
  Table.parse((await send('post', '/tables', { zoneId: zone.id, label: 'A1', seats: 2 })).body);
  const { fingerprint } = FloorPlanPreview.parse((await send('post', '/floor-plan/import/preview', { layout })).body);
  expect((await send('put', '/floor-plan', { layout, fingerprint })).status).toBe(200);
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

describe('through the routes', () => {
  it('organisation B gets 404 on every route of A’s drawing', async () => {
    const own = base(orgA, orgA.locationId);
    const headers = { headers: idempotency() };
    expect((await adminB.send('get', `${own}/floor-plan`)).status).toBe(404);
    expect((await adminB.send('post', `${own}/floor-plan/import/preview`, { layout }, headers)).status).toBe(404);
    const put = { layout, fingerprint: 'a'.repeat(64) };
    expect((await adminB.send('put', `${own}/floor-plan`, put, { headers: idempotency() })).status).toBe(404);
  });

  it('the same file links nothing in B, nor in A’s second location, and neither sees A’s drawing', async () => {
    for (const [who, where] of [
      [adminB, base(orgB, orgB.locationId)],
      [adminA, base(orgA, secondA)],
    ] as const) {
      expect(FloorPlanSet.parse((await who.send('get', `${where}/floor-plan`)).body).plans).toEqual([]);
      const seen = await who.send('post', `${where}/floor-plan/import/preview`, { layout }, { headers: idempotency() });
      expect(FloorPlanPreview.parse(seen.body)).toMatchObject({
        linked: [],
        tillOnly: [{ label: 'A1', reason: 'not_in_book' }],
        replaces: false,
      });
    }
  });
});

describe('row-level security in the database', () => {
  it('in B’s context A’s rows do not exist and cannot be written; without a context there is nothing', async () => {
    const client = await appClient(tdb);
    const drawn = ['floor_plan', 'floor_plan_table', 'floor_plan_object'];
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.organisation_id', $1, true)`, [orgA.organisationId]);
      for (const table of drawn) {
        const { rows } = await client.query(`SELECT count(*)::int AS n FROM ${table}`);
        expect(rows[0].n, table).toBe(1);
      }
      await client.query(`SELECT set_config('app.organisation_id', $1, true)`, [orgB.organisationId]);
      for (const table of drawn) {
        const { rows } = await client.query(`SELECT count(*)::int AS n FROM ${table}`);
        expect(rows[0].n, table).toBe(0);
      }
      await expect(
        client.query(
          `INSERT INTO floor_plan (organisation_id, location_id, name, sort_order) VALUES ($1, $2, 'Ingeschoven', 0)`,
          [orgA.organisationId, orgA.locationId],
        ),
      ).rejects.toThrow(/row-level security/);
      await client.query('ROLLBACK');
      for (const table of drawn) {
        const { rows } = await client.query(`SELECT count(*)::int AS n FROM ${table}`);
        expect(rows[0].n, table).toBe(0);
      }
    } finally {
      await client.end();
    }
  });
});
