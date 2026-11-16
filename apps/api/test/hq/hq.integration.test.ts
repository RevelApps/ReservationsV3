import type { INestApplication } from '@nestjs/common';
import {
  AuditPage,
  HqDay,
  HqWeek,
  PublicLocation,
  ReservationResult,
  SiblingLinks,
  Table,
  Zone,
} from '@guestit/contracts';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp, TestCaptcha } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';

// Block B22c (HQ-001, HQ-006, HQ-007; decision B8; register DR-75): HQ's
// combined day list and week strip over two locations, HQ acting at any
// location of its organisation only with reservation.group_manage, the HQ
// marker in the audit, and the sibling-link settings reaching the public
// booking page.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const DATE = '2026-09-28';
const second = { id: '', path: (_: string) => '', zone: '', table: '' };
let manager: Awaited<ReturnType<typeof signIn>>;
let viewer: Awaited<ReturnType<typeof signIn>>;

const org = (suffix: string) => `/orgs/${r.scope.organisationId}${suffix}`;

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, captcha: new TestCaptcha() });
  r = await restaurant(app, 'hq-a');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  // A second location of the same organisation, created by HQ (block B04 route), with one service and table.
  const created = await r.admin.send(
    'post',
    org('/locations'),
    {
      name: 'Amersfoort',
      slug: 'hq-a-amersfoort',
      publicSlug: 'pub-hq-a-amersfoort',
      timezone: 'Europe/Amsterdam',
      address: { town: 'Amersfoort', country: 'NL' },
    },
    { headers: idempotency() },
  );
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  second.id = created.body.id;
  second.path = (suffix: string) => org(`/locations/${second.id}${suffix}`);
  for (let weekday = 1; weekday <= 7; weekday += 1) {
    const res = await r.admin.send(
      'post',
      second.path('/services'),
      { weekday, name: 'Diner', startTime: '17:00', endTime: '22:00' },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
  }
  second.zone = Zone.parse(
    (await r.admin.send('post', second.path('/zones'), { name: 'Zaal' }, { headers: idempotency() })).body,
  ).id;
  second.table = Table.parse(
    (
      await r.admin.send(
        'post',
        second.path('/tables'),
        { zoneId: second.zone, label: 'A1', seats: 6 },
        { headers: idempotency() },
      )
    ).body,
  ).id;
  const managerUser = await createStaff(app);
  await grant(app, managerUser.id, r.scope, 'location_manager');
  manager = await signIn(app, managerUser.email);
  // A custom HQ role with the reservation permissions but without reservation.group_manage (DR-75 a).
  const { rows } = await owner.query<{ id: string }>(
    `INSERT INTO role (organisation_id, key, name, scope_type, system)
     VALUES ($1, 'hq_viewer', 'HQ viewer', 'organisation', false) RETURNING id`,
    [r.scope.organisationId],
  );
  await owner.query(
    `INSERT INTO role_permission (role_id, permission_key)
     SELECT $1, unnest(ARRAY['reservation.read', 'location.read', 'reservation.create', 'reservation.modify',
                             'reservation.cancel', 'table.assign'])`,
    [rows[0]!.id],
  );
  const viewerUser = await createStaff(app);
  await grant(app, viewerUser.id, { organisationId: r.scope.organisationId }, 'hq_viewer');
  viewer = await signIn(app, viewerUser.email);
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

const book = async (
  who: Awaited<ReturnType<typeof signIn>>,
  path: (s: string) => string,
  body: object,
): Promise<ReturnType<typeof ReservationResult.parse>['reservation']> => {
  const res = await who.send(
    'post',
    path('/reservations'),
    { date: DATE, time: '19:00', partySize: 2, channel: 'counter', ...body },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return ReservationResult.parse(res.body).reservation;
};

const actorScopeOf = async (entityId: string, action: string) =>
  (
    await owner.query<{ actor_scope: string | null; location_id: string | null }>(
      'SELECT actor_scope, location_id FROM audit_event WHERE entity_id = $1 AND action = $2',
      [entityId, action],
    )
  ).rows;

describe('HQ acts at every location of its organisation (HQ-006; DR-75 a, b)', () => {
  it('an organisation administrator books at the other location; the audit marks it as HQ with that location', async () => {
    const booked = await book(r.admin, second.path, {
      seat: { type: 'table', id: second.table },
      guest: { name: 'HQ Gast' },
    });
    expect(booked.locationId).toBe(second.id);
    expect(await actorScopeOf(booked.id, 'reservation.create')).toEqual([
      { actor_scope: 'organisation', location_id: second.id },
    ]);
    // The audit search and the reservation's history show it.
    const page = AuditPage.parse((await r.admin.send('get', org(`/audit?entity=${booked.id}`))).body);
    expect(page.items[0]).toMatchObject({ action: 'reservation.create', actorScope: 'organisation' });
  });

  it('a location manager’s action is marked as at the location; a system action carries no scope', async () => {
    const booked = await book(manager, r.path, { seat: { type: 'table', id: r.k1.id }, guest: { name: 'Lokaal' } });
    expect(await actorScopeOf(booked.id, 'reservation.create')).toEqual([
      { actor_scope: 'location', location_id: r.scope.locationId },
    ]);
    const { rows } = await owner.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM audit_event WHERE actor_type <> 'staff' AND actor_scope IS NOT NULL`,
    );
    expect(rows[0]!.n).toBe(0);
  });

  it('an HQ role without reservation.group_manage reads every location but books, changes and cancels nowhere', async () => {
    expect((await viewer.send('get', org(`/reservations?businessDate=${DATE}`))).status).toBe(200);
    expect((await viewer.send('get', second.path(`/reservations?businessDate=${DATE}`))).status).toBe(200);
    for (const path of [r.path, second.path]) {
      const res = await viewer.send(
        'post',
        path('/reservations'),
        { date: DATE, time: '20:00', partySize: 2, channel: 'counter' },
        { headers: idempotency() },
      );
      expect(res.status).toBe(403);
      expect(errorOf(res).code).toBe('FORBIDDEN');
    }
    const existing = await book(r.admin, r.path, { seat: { type: 'table', id: r.k2.id }, guest: { name: 'Bestaand' } });
    const cancel = await viewer.send(
      'post',
      r.path(`/reservations/${existing.id}/cancel`),
      {},
      { headers: idempotency() },
    );
    expect(cancel.status).toBe(403);
    const change = await viewer.send(
      'patch',
      r.path(`/reservations/${existing.id}`),
      { partySize: 3, version: existing.version },
      { headers: idempotency() },
    );
    expect(change.status).toBe(403);
  });
});

describe('the combined day list and week strip (DR-75 c)', () => {
  it('lists every location for the date with its bookings and counts; cancelled shown, not counted', async () => {
    const request = await book(r.admin, r.path, {
      time: '20:30',
      partySize: 3,
      bookingStatus: 'request',
      seat: { type: 'zone', id: r.kamer.id },
      guest: { name: 'Aanvraag' },
    });
    const gone = await book(r.admin, second.path, { time: '18:00', seat: { type: 'zone', id: second.zone } });
    expect(
      (await r.admin.send('post', second.path(`/reservations/${gone.id}/cancel`), {}, { headers: idempotency() }))
        .status,
    ).toBe(200);
    const day = HqDay.parse((await r.admin.send('get', org(`/reservations?businessDate=${DATE}`))).body);
    expect(day.locations.map((l) => l.locationId)).toEqual([second.id, r.scope.locationId]); // by name
    const [amersfoort, home] = day.locations;
    expect(amersfoort!.items.map((i) => [i.time, i.bookingStatus, i.seat])).toEqual([
      ['18:00', 'cancelled', null],
      ['19:00', 'confirmed', 'A1'],
    ]);
    expect(amersfoort!.totals).toEqual({ reservations: 1, covers: 2, requests: 0, unassigned: 0 });
    expect(home!.items.find((i) => i.id === request.id)).toMatchObject({ bookingStatus: 'request', partySize: 3 });
    expect(home!.totals.requests).toBe(1);
    expect(day.totals.reservations).toBe(amersfoort!.totals.reservations + home!.totals.reservations);
    expect(day.totals.covers).toBe(amersfoort!.totals.covers + home!.totals.covers);
  });

  it('the week strip counts covers per location per date', async () => {
    const week = HqWeek.parse((await r.admin.send('get', org('/reservations/week?from=2026-09-27'))).body);
    expect(week.dates).toEqual([
      '2026-09-27',
      '2026-09-28',
      '2026-09-29',
      '2026-09-30',
      '2026-10-01',
      '2026-10-02',
      '2026-10-03',
    ]);
    const amersfoort = week.locations.find((l) => l.locationId === second.id)!;
    expect(amersfoort.days[1]).toEqual({ reservations: 1, covers: 2 });
    expect(amersfoort.days[0]).toEqual({ reservations: 0, covers: 0 });
  });

  it('a location membership does not open the combined list (403); a bad date is 422', async () => {
    expect((await manager.send('get', org(`/reservations?businessDate=${DATE}`))).status).toBe(403);
    expect((await manager.send('get', org('/reservations/week?from=2026-09-27'))).status).toBe(403);
    expect((await r.admin.send('get', org('/reservations?businessDate=28-09-2026'))).status).toBe(422);
    expect((await r.admin.send('get', org('/reservations'))).status).toBe(422);
  });
});

describe('sibling links (HQ-007; DR-75 d)', () => {
  const publicLocation = async (slug: string) =>
    PublicLocation.parse((await request(app.getHttpServer()).get(`/public/book/${slug}`)).body);

  it('are on by default: each public page suggests the other locations', async () => {
    const links = SiblingLinks.parse((await r.admin.send('get', org('/sibling-links'))).body);
    expect(links).toMatchObject({ enabled: true, version: 0 });
    expect(links.locations.every((l) => l.shown)).toBe(true);
    expect((await publicLocation('pub-hq-a')).siblings).toEqual([
      { name: 'Amersfoort', publicSlug: 'pub-hq-a-amersfoort', town: 'Amersfoort' },
    ]);
    expect((await publicLocation('pub-hq-a-amersfoort')).siblings.map((s) => s.publicSlug)).toEqual(['pub-hq-a']);
  });

  it('a hidden location is not suggested; switched off, none is; audited; a stale version or a foreign id is refused', async () => {
    const save = (body: object) => r.admin.send('put', org('/sibling-links'), body, { headers: idempotency() });
    const hidden = await save({ enabled: true, hidden: [second.id], version: 0 });
    expect(hidden.status, JSON.stringify(hidden.body)).toBe(200);
    const after = SiblingLinks.parse(hidden.body);
    expect(after.locations.find((l) => l.locationId === second.id)!.shown).toBe(false);
    expect(after.version).toBe(1);
    expect((await publicLocation('pub-hq-a')).siblings).toEqual([]);
    expect((await publicLocation('pub-hq-a-amersfoort')).siblings).toHaveLength(1);

    const off = SiblingLinks.parse((await save({ enabled: false, hidden: [], version: 1 })).body);
    expect(off.enabled).toBe(false);
    expect((await publicLocation('pub-hq-a-amersfoort')).siblings).toEqual([]);

    expect((await save({ enabled: true, hidden: [], version: 1 })).status).toBe(409);
    const foreign = await save({ enabled: true, hidden: ['0192f0a0-0000-7000-8000-000000000001'], version: 2 });
    expect(foreign.status).toBe(422);
    const { rows } = await owner.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM audit_event WHERE action = 'settings.siblings' AND organisation_id = $1`,
      [r.scope.organisationId],
    );
    expect(rows[0]!.n).toBe(2);
    // The B22a HQ defaults share the version and keep the switch.
    const hq = (await r.admin.send('get', org('/settings'))).body;
    expect(hq.version).toBe(2);
    const { organisationId: _o, ...defaults } = hq;
    expect((await r.admin.send('put', org('/settings'), defaults, { headers: idempotency() })).status).toBe(200);
    expect(SiblingLinks.parse((await r.admin.send('get', org('/sibling-links'))).body).enabled).toBe(false);
  });

  it('a location manager cannot change them', async () => {
    expect((await manager.send('get', org('/sibling-links'))).status).toBe(403);
    expect(
      (
        await manager.send(
          'put',
          org('/sibling-links'),
          { enabled: true, hidden: [], version: 3 },
          { headers: idempotency() },
        )
      ).status,
    ).toBe(403);
  });
});
