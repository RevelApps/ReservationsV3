import type { INestApplication } from '@nestjs/common';
import {
  ApplyPlanResult,
  DEFAULT_WEIGHTS,
  LocationOptimizerConfig,
  OrganisationOptimizerConfig,
  ReservationResult,
} from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { OptimizerBudget } from '../../src/modules/optimizer/optimizer.service';
import {
  applyBody,
  book as bookIn,
  dinner as dinnerOf,
  planFor as planIn,
  reload as reloadIn,
  tableSeat,
  wasteful as wastefulIn,
} from './optimizer-setup';

// Block B19 — the optimizer's plan and its application (OPT-002..004,
// OPT-011; decision B11 advice only; ADR 0005; register DR-85), over HTTP on
// the real database:
//   - a plan is read only: nothing changes (acceptance 4: never applied without a staff action);
//   - applying moves the accepted tables in one transaction; a booking far ahead stays provisional;
//   - a reservation changed meanwhile fails the whole application with STALE_PLAN (acceptance 2);
//   - final and locked assignments are planned around, never moved (DR-85 c); after the cutoff
//     provisional tables stay too;
//   - the configuration: HQ defaults, a location's overrides, components of block B21 refused;
//   - beyond the hard time budget 503 OPTIMIZER_UNAVAILABLE, and manual assignment keeps working
//     (acceptance 5).
// The restaurant (capacity-setup.ts): dinner 17:00–22:00 every day; Kamer K1, K2 (4 seats); Serre
// S1, S2 (2) and S1+S2 (4); stay 90, turn 15 minutes; Europe/Amsterdam. The clock stands on
// Thursday 24 September 2026, 19:32 local (17:32Z).

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T17:32:00.000Z'));
const TODAY = '2026-09-24';

const send = (method: 'get' | 'post' | 'patch' | 'put', path: string, payload?: object) =>
  method === 'get'
    ? r.admin.send('get', r.path(path))
    : r.admin.send(method, r.path(path), payload ?? {}, { headers: idempotency() });
const orgSend = (method: 'get' | 'put', payload?: object) =>
  method === 'get'
    ? r.admin.send('get', `/orgs/${r.scope.organisationId}/optimizer/config`)
    : r.admin.send('put', `/orgs/${r.scope.organisationId}/optimizer/config`, payload ?? {}, {
        headers: idempotency(),
      });

const dinner = (date: string) => dinnerOf(r, date);
const seat = tableSeat;
const book = (body: Record<string, unknown>) => bookIn(r, body);
const reload = (id: string) => reloadIn(r, id);
const wasteful = (date: string, time: string) => wastefulIn(r, date, time);
const planFor = (date: string) => planIn(r, date);

async function assignmentRows(reservationId: string) {
  const { rows } = await owner.query<{
    active: boolean;
    state: string;
    origin: string;
    plan_id: string | null;
    optimizer_version: string | null;
    table_id: string | null;
  }>(
    `SELECT active, state, origin, plan_id, optimizer_version, table_id FROM table_assignment
      WHERE reservation_id = $1 ORDER BY created_at, id`,
    [reservationId],
  );
  return rows;
}

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'optimizer-a');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('a plan is advice: it changes nothing (acceptance 4)', () => {
  it('proposes the free two-top for the party on a four-top; the reservation and its table stay as they were', async () => {
    const web = await wasteful('2026-09-28', '19:00');
    const before = await assignmentRows(web.id);
    const plan = await planFor('2026-09-28');
    expect(plan.moves).toEqual([
      expect.objectContaining({
        reservationId: web.id,
        reservationVersion: web.version,
        assignmentId: web.assignment!.id,
        from: expect.objectContaining({ id: web.seatId }),
        to: { type: 'table', id: r.s1.id, label: 'S1' },
      }),
    ]);
    expect(plan.score.total).toBeGreaterThan(plan.current.total);
    expect(plan.cutoffPassed).toBe(false);
    expect(await reload(web.id)).toEqual(web);
    expect(await assignmentRows(web.id)).toEqual(before);
  });

  it('every score breaks down into weighted components (acceptance 3)', async () => {
    const plan = await planFor('2026-09-28');
    const sum = plan.score.components.reduce((total, component) => total + component.contribution, 0);
    expect(plan.score.total).toBeCloseTo(sum, 3);
    expect(plan.weights).toEqual(DEFAULT_WEIGHTS);
    expect(plan.score.components.map((component) => component.key)).toContain('seatWaste');
  });

  it('the same situation gives the same plan, with the same id (acceptance 1)', async () => {
    const first = await planFor('2026-09-28');
    const second = await planFor('2026-09-28');
    expect(second).toEqual(first);
  });

  it('a service that does not run on that date is refused', async () => {
    const res = await send('post', '/assignments/plan', { date: '2026-09-28', serviceId: r.lateId });
    expect(res.status).toBe(422);
    expect(errorOf(res).details).toEqual([{ field: 'serviceId', code: 'no-service' }]);
  });
});

describe('applying a plan (staff action, one transaction)', () => {
  it('moves the accepted table; far ahead it stays provisional, written by the optimizer and naming the plan', async () => {
    const web = await wasteful('2026-09-29', '19:00');
    const plan = await planFor('2026-09-29');
    const res = await send('post', '/assignments/plan/apply', applyBody(plan));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const result = ApplyPlanResult.parse(res.body);
    expect(result).toMatchObject({ planId: plan.planId, applied: 1 });
    const after = result.reservations[0]!;
    expect(after).toMatchObject({ id: web.id, seatId: r.s1.id, zoneId: r.serre.id, version: web.version + 1 });
    expect(after.assignment).toMatchObject({ state: 'provisional', origin: 'optimizer', locked: false });
    const rows = await assignmentRows(web.id);
    expect(rows.at(-1)).toMatchObject({
      active: true,
      state: 'provisional',
      origin: 'optimizer',
      plan_id: plan.planId,
      optimizer_version: plan.optimizerVersion,
      table_id: r.s1.id,
    });
    expect(rows.filter((row) => row.active)).toHaveLength(1);
    // Planned again, nothing is left to improve.
    expect((await planFor('2026-09-29')).moves).toEqual([]);
  });

  it('is audited per reservation and as one plan, without personal data', async () => {
    const plan = await planFor('2026-09-30');
    expect(plan.moves).toEqual([]);
    const web = await wasteful('2026-09-30', '20:00');
    const fresh = await planFor('2026-09-30');
    const res = await send('post', '/assignments/plan/apply', applyBody(fresh));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const { rows } = await owner.query<{ action: string; entity_id: string; after_json: unknown; actor_id: string }>(
      `SELECT action, entity_id, after_json, actor_id FROM audit_event
        WHERE (action = 'optimizer.plan_applied' AND entity_id = $1)
           OR (action = 'reservation.update' AND entity_id = $2)
        ORDER BY occurred_at, id`,
      [fresh.planId, web.id],
    );
    expect(rows.map((row) => row.action)).toEqual(['reservation.update', 'optimizer.plan_applied']);
    expect(rows.every((row) => row.actor_id === r.adminId)).toBe(true);
    const text = JSON.stringify(rows);
    expect(text).not.toContain('example.nl');
    expect(text).not.toContain('Online Gast');
  });

  it('a reservation changed after the plan fails the whole application with STALE_PLAN; nothing moves (acceptance 2)', async () => {
    const web = await wasteful('2026-10-01', '19:00');
    const plan = await planFor('2026-10-01');
    expect(plan.moves).toHaveLength(1);
    const changed = await send('patch', `/reservations/${web.id}`, {
      version: web.version,
      patch: { note: 'Raam graag' },
    });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    const res = await send('post', '/assignments/plan/apply', applyBody(plan));
    expect(res.status).toBe(409);
    expect(errorOf(res)).toMatchObject({ code: 'STALE_PLAN', details: [{ field: 'moves.0', code: 'version' }] });
    const after = await reload(web.id);
    expect(after.seatId).toBe(web.seatId);
    expect(after.assignment).toEqual(web.assignment);
  });

  it('a table taken by someone else since the plan fails it too, and nothing moves', async () => {
    const web = await wasteful('2026-10-02', '19:00');
    const plan = await planFor('2026-10-02');
    await book({ date: '2026-10-02', time: '19:00', seat: seat(r.s1) });
    const res = await send('post', '/assignments/plan/apply', applyBody(plan));
    expect(res.status).toBe(409);
    expect(errorOf(res).code).toBe('STALE_PLAN');
    expect(errorOf(res).details).toContainEqual({ field: 'moves.0', code: 'occupied' });
    expect((await reload(web.id)).seatId).toBe(web.seatId);
  });

  it('another optimizer version, or the same reservation twice, is refused', async () => {
    await wasteful('2026-10-03', '19:00');
    const plan = await planFor('2026-10-03');
    const old = await send('post', '/assignments/plan/apply', { ...applyBody(plan), optimizerVersion: 'b18.0' });
    expect(old.status).toBe(409);
    expect(errorOf(old).details).toEqual([{ field: 'optimizerVersion', code: 'optimizer-version' }]);
    const body = applyBody(plan);
    const twice = await send('post', '/assignments/plan/apply', { ...body, moves: [body.moves[0], body.moves[0]] });
    expect(twice.status).toBe(422);
  });
});

describe('what a plan may move (DR-85 c)', () => {
  it('a final table chosen by staff stays, and an application that tries to move it is refused', async () => {
    const date = '2026-10-05';
    const phone = await book({ date, time: '19:00', seat: seat(r.k1) });
    const plan = await planFor(date);
    expect(plan.moves).toEqual([]);
    expect(plan.fixed).toContainEqual({ reservationId: phone.id, seatId: r.k1.id, why: 'final', wouldMoveTo: null });
    expect(plan.lockCost).toBeNull();
    const res = await send('post', '/assignments/plan/apply', {
      ...applyBody(plan, []),
      moves: [
        {
          reservationId: phone.id,
          reservationVersion: phone.version,
          assignmentId: phone.assignment!.id,
          toSeatId: r.s1.id,
        },
      ],
    });
    expect(res.status).toBe(409);
    expect(errorOf(res).details).toContainEqual({ field: 'moves.0', code: 'final' });
    expect((await reload(phone.id)).seatId).toBe(r.k1.id);
  });

  it('a locked table stays', async () => {
    const web = await wasteful('2026-10-06', '19:00');
    const lock = await send('post', `/assignments/${web.assignment!.id}/lock`, { version: web.version });
    expect(lock.status, JSON.stringify(lock.body)).toBe(200);
    const plan = await planFor('2026-10-06');
    expect(plan.moves).toEqual([]);
    expect(plan.fixed).toContainEqual({
      reservationId: web.id,
      seatId: web.seatId,
      why: 'locked',
      // Block B20 (acceptance 2): the plan states the consequence — without the lock it would move to S1.
      wouldMoveTo: { type: 'table', id: r.s1.id, label: 'S1' },
    });
    expect(plan.lockCost).toBeGreaterThan(0);
  });

  it('a reservation without a table is seated; applied, its table is provisional', async () => {
    const date = '2026-10-07';
    const zone = await book({ date, time: '19:30', partySize: 4, seat: { type: 'zone', id: r.kamer.id } });
    expect(zone.seatId).toBeNull();
    const plan = await planFor(date);
    expect(plan.moves).toEqual([
      expect.objectContaining({ reservationId: zone.id, assignmentId: null, from: null, partySize: 4 }),
    ]);
    const res = await send('post', '/assignments/plan/apply', applyBody(plan));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const after = ApplyPlanResult.parse(res.body).reservations[0]!;
    expect(after.seatId).not.toBeNull();
    expect(after.assignment).toMatchObject({ state: 'provisional', origin: 'optimizer' });
  });

  it('after the cutoff a provisional table stays; a reservation without one is seated, and final', async () => {
    const web = await wasteful(TODAY, '21:00');
    const zone = await book({ date: TODAY, time: '21:15', seat: { type: 'zone', id: r.serre.id } });
    const plan = await planFor(TODAY);
    expect(plan.cutoffPassed).toBe(true);
    expect(plan.fixed).toContainEqual({ reservationId: web.id, seatId: web.seatId, why: 'cutoff', wouldMoveTo: null });
    expect(plan.moves.map((move) => move.reservationId)).toEqual([zone.id]);
    const res = await send('post', '/assignments/plan/apply', applyBody(plan));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(ApplyPlanResult.parse(res.body).reservations[0]!.assignment).toMatchObject({
      state: 'final',
      origin: 'optimizer',
    });
  });
});

describe('the table attributes a reservation asked for are kept', () => {
  it('stored with the reservation; a later move to a table without wheelchair access is refused', async () => {
    await owner.query(`UPDATE floor_table SET attributes = '{wheelchair}' WHERE id = $1`, [r.k2.id]);
    const res = await send('post', '/reservations', {
      date: '2026-10-08',
      time: '19:00',
      partySize: 2,
      channel: 'counter',
      seat: seat(r.k2),
      requiredAttributes: ['wheelchair'],
      preferredAttributes: ['quiet'],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const booked = ReservationResult.parse(res.body).reservation;
    expect(booked).toMatchObject({ requiredAttributes: ['wheelchair'], preferredAttributes: ['quiet'] });
    const move = await send('patch', `/reservations/${booked.id}`, {
      version: booked.version,
      patch: { seat: seat(r.s1) },
    });
    expect(move.status).toBe(422);
    expect(errorOf(move).details).toContainEqual({ field: 'seatId', code: 'attribute-missing' });
    await owner.query(`UPDATE floor_table SET attributes = '{}' WHERE id = $1`, [r.k2.id]);
  });
});

describe('the configuration (OPT-011)', () => {
  it('starts at the built-in defaults: the agreed weights, a 120-minute cutoff, advice only', async () => {
    const res = await send('get', '/optimizer/config');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const config = LocationOptimizerConfig.parse(res.body);
    expect(config).toMatchObject({
      weights: { value: DEFAULT_WEIGHTS, source: 'organisation' },
      cutoffMinutes: { value: 120, source: 'organisation' },
      mode: 'advice',
      version: 0,
    });
    expect(config.components.filter((component) => component.available).map((component) => component.key)).toEqual([
      'seatWaste',
      'combinationCost',
      'moveCount',
      'fragmentation',
      'futureValue',
      'guestPreference',
    ]);
  });

  it('HQ sets a default; the location follows it, takes its own value and goes back', async () => {
    const hq = OrganisationOptimizerConfig.parse((await orgSend('get')).body);
    const set = await orgSend('put', {
      weights: { ...DEFAULT_WEIGHTS, seatWaste: 2 },
      cutoffMinutes: 90,
      version: hq.version,
    });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    let config = LocationOptimizerConfig.parse((await send('get', '/optimizer/config')).body);
    expect(config.weights).toMatchObject({ source: 'organisation', value: { seatWaste: 2 } });
    expect(config.cutoffMinutes).toEqual({ value: 90, source: 'organisation', organisation: 90 });
    const own = await send('put', '/optimizer/config', {
      overrides: { weights: null, cutoffMinutes: 30 },
      version: config.version,
    });
    expect(own.status, JSON.stringify(own.body)).toBe(200);
    config = LocationOptimizerConfig.parse(own.body);
    expect(config.cutoffMinutes).toEqual({ value: 30, source: 'location', organisation: 90 });
    const back = await send('put', '/optimizer/config', {
      overrides: { weights: null, cutoffMinutes: null },
      version: config.version,
    });
    expect(LocationOptimizerConfig.parse(back.body).cutoffMinutes).toEqual({
      value: 90,
      source: 'organisation',
      organisation: 90,
    });
    const reset = await orgSend('put', {
      weights: DEFAULT_WEIGHTS,
      cutoffMinutes: 120,
      version: OrganisationOptimizerConfig.parse(set.body).version,
    });
    expect(reset.status).toBe(200);
  });

  it('a weight for a component that is computed only from block B21 is refused', async () => {
    const hq = OrganisationOptimizerConfig.parse((await orgSend('get')).body);
    const res = await orgSend('put', {
      weights: { ...DEFAULT_WEIGHTS, turnEfficiency: 1 },
      cutoffMinutes: 120,
      version: hq.version,
    });
    expect(res.status).toBe(422);
    expect(errorOf(res).details).toEqual([{ field: 'weights.turnEfficiency', code: 'component_unavailable' }]);
  });

  it('a stale version is refused; a change is audited', async () => {
    const res = await orgSend('put', { weights: DEFAULT_WEIGHTS, cutoffMinutes: 120, version: 99 });
    expect(res.status).toBe(409);
    expect(errorOf(res).code).toBe('STALE_VERSION');
    const { rows } = await owner.query<{ n: string }>(
      `SELECT count(*) AS n FROM audit_event WHERE organisation_id = $1 AND action = 'optimizer.configure'`,
      [r.scope.organisationId],
    );
    expect(Number(rows[0]!.n)).toBeGreaterThanOrEqual(4);
  });

  it('the plan uses the location’s weights: when a move costs more than it gains, nothing moves', async () => {
    await wasteful('2026-10-09', '19:00');
    expect((await planFor('2026-10-09')).moves).toHaveLength(1);
    const current = LocationOptimizerConfig.parse((await send('get', '/optimizer/config')).body);
    const own = await send('put', '/optimizer/config', {
      overrides: { weights: { ...DEFAULT_WEIGHTS, moveCount: 10 }, cutoffMinutes: null },
      version: current.version,
    });
    expect(own.status, JSON.stringify(own.body)).toBe(200);
    const plan = await planFor('2026-10-09');
    expect(plan.weights.moveCount).toBe(10);
    expect(plan.moves).toEqual([]);
    await send('put', '/optimizer/config', {
      overrides: { weights: null, cutoffMinutes: null },
      version: LocationOptimizerConfig.parse(own.body).version,
    });
  });
});

describe('beyond the time budget (acceptance 5)', () => {
  it('answers 503 OPTIMIZER_UNAVAILABLE, and assigning a table by hand keeps working', async () => {
    const slow = await startTestApp({
      url: tdb.appUrl,
      memberships: false,
      clock,
      optimizerBudget: new OptimizerBudget(0, 0),
    });
    try {
      const user = await createStaff(slow);
      await grant(slow, user.id, { organisationId: r.scope.organisationId }, 'organisation_admin');
      const staff = await signIn(slow, user.email);
      const web = await wasteful('2026-10-12', '19:00');
      const res = await staff.send(
        'post',
        r.path('/assignments/plan'),
        { date: '2026-10-12', serviceId: dinner('2026-10-12') },
        { headers: idempotency() },
      );
      expect(res.status).toBe(503);
      expect(errorOf(res).code).toBe('OPTIMIZER_UNAVAILABLE');
      const manual = await staff.send(
        'patch',
        r.path(`/reservations/${web.id}`),
        { version: web.version, patch: { seat: seat(r.s2) } },
        { headers: idempotency() },
      );
      expect(manual.status, JSON.stringify(manual.body)).toBe(200);
      expect(ReservationResult.parse(manual.body).reservation.seatId).toBe(r.s2.id);
    } finally {
      await slow.close();
    }
  });
});
