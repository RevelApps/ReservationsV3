import type { INestApplication } from '@nestjs/common';
import {
  DecisionPage,
  Explanation,
  type OptimizerDecision,
  RecommendationList,
  type Reservation,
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
import { book, dinner, reload, tableSeat, wasteful } from './optimizer-setup';

// Block B20 — suggestions, explanations and the decision log (OPT-005..009;
// decision B11 advice only; register DR-86), over HTTP on the real database:
//   - every table write leaves a decision: candidates, why each other seat was discarded or ranked
//     lower, the trigger, origin and versions (DR-86 b; acceptance 3, 4);
//   - the real outcome is written into it when it happens (DR-86 d);
//   - suggestions come from the current plan, change nothing, and are applied only by a staff
//     action through the plan application (acceptance 1); ignoring one is recorded and hides it
//     until the situation changes (DR-86 c);
//   - the decision log lists it all, paged, without personal data.
// The restaurant (capacity-setup.ts): dinner 17:00–22:00; Kamer K1, K2 (4 seats); Serre S1, S2 (2)
// and S1+S2 (4). The clock stands on Thursday 24 September 2026, 19:32 local.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T17:32:00.000Z'));
const TODAY = '2026-09-24';

const get = (path: string) => r.admin.send('get', r.path(path));
const post = (path: string, body: object) => r.admin.send('post', r.path(path), body, { headers: idempotency() });

async function decisionsOf(reservationId: string): Promise<OptimizerDecision[]> {
  const res = await get(`/optimizer/decisions?from=2026-09-01&to=2026-12-31&reservationId=${reservationId}&limit=200`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return DecisionPage.parse(res.body).items;
}

async function recommendationsFor(date: string): Promise<RecommendationList['services'][number]> {
  const res = await get(`/assignments/recommendations?date=${date}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  const list = RecommendationList.parse(res.body);
  return list.services.find((service) => service.serviceId === dinner(r, date))!;
}

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'decisions-a');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('every table write leaves a decision (DR-86 b; acceptance 3, 4)', () => {
  it('staff seat a party of four: the other seats with why they were discarded or ranked lower', async () => {
    const booked = await book(r, { date: '2026-09-28', time: '19:00', partySize: 4, seat: tableSeat(r.k1) });
    const [decision] = await decisionsOf(booked.id);
    expect(decision).toMatchObject({
      kind: 'assignment',
      trigger: 'booking',
      origin: 'staff',
      actorType: 'staff',
      assignmentId: booked.assignment!.id,
      seat: { type: 'table', id: r.k1.id, label: 'K1' },
      mode: 'advice',
      staffOverride: false,
      planId: null,
      // Block B21b (register DR-89 a): the stay prediction recorded with the booking — without history the
      // planned 90 minutes (source default) — and the ids of the predictions recorded with it.
      predictedDurationMinutes: 90,
      outcome: { actualSeatId: null, finalStatus: null },
    });
    expect(decision!.predictionIds).toHaveLength(1);
    const byLabel = new Map(decision!.candidates.map((candidate) => [candidate.seat.label, candidate]));
    expect(byLabel.get('K1')).toMatchObject({ status: 'chosen', rank: 1 });
    expect(byLabel.get('K2')).toMatchObject({ status: 'feasible', rank: 2, reasons: [] });
    expect(byLabel.get('S1')).toMatchObject({ status: 'discarded', rank: null, reasons: ['too-small'] });
    expect(decision!.scores.weights).not.toBeNull();
  });

  it('staff choosing another seat than the engine’s first choice is marked as an override', async () => {
    const booked = await book(r, { date: '2026-09-28', time: '20:00', partySize: 2, seat: tableSeat(r.k2) });
    const [decision] = await decisionsOf(booked.id);
    expect(decision).toMatchObject({ staffOverride: true, seat: { label: 'K2' } });
    expect(decision!.candidates.find((candidate) => candidate.rank === 1)!.seat.label).toBe('S1');
  });

  it('an online booking seated by the server: origin engine, by the guest', async () => {
    const web = await wasteful(r, '2026-09-29', '19:00');
    const [decision] = await decisionsOf(web.id);
    expect(decision).toMatchObject({ trigger: 'booking', origin: 'engine', actorType: 'guest', staffOverride: false });
    // The two-tops were taken when the server chose: the decision shows why.
    const s1 = decision!.candidates.find((candidate) => candidate.seat.label === 'S1')!;
    expect(s1.status).toBe('discarded');
    expect(s1.reasons).toContain('occupied');
  });

  it('a walk-in and a staff move each leave their own decision', async () => {
    const walkIn = await post('/walk-ins', { partySize: 2 });
    expect(walkIn.status, JSON.stringify(walkIn.body)).toBe(201);
    const walked = ReservationResult.parse(walkIn.body).reservation;
    expect((await decisionsOf(walked.id))[0]).toMatchObject({ trigger: 'walk_in', origin: 'staff' });

    const booked = await book(r, { date: '2026-09-30', time: '19:00', partySize: 2, seat: tableSeat(r.s1) });
    const moved = await r.admin.send(
      'patch',
      r.path(`/reservations/${booked.id}`),
      { version: booked.version, patch: { seat: tableSeat(r.s2) } },
      { headers: idempotency() },
    );
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    const decisions = await decisionsOf(booked.id);
    expect(decisions.map((decision) => [decision.trigger, decision.seat!.label])).toEqual([
      ['booking', 'S1'],
      ['manual', 'S2'],
    ]);
  });
});

describe('why this table (acceptance 3)', () => {
  it('answers with the recorded decision', async () => {
    const booked = await book(r, { date: '2026-10-01', time: '19:00', partySize: 4, seat: tableSeat(r.k1) });
    const res = await get(`/assignments/${booked.assignment!.id}/explain`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const explanation = Explanation.parse(res.body);
    expect(explanation).toMatchObject({
      source: 'recorded',
      reservationId: booked.id,
      origin: 'staff',
      seat: { id: r.k1.id },
    });
    expect(explanation.decision!.assignmentId).toBe(booked.assignment!.id);
    expect(explanation.candidates.filter((candidate) => candidate.status === 'discarded').length).toBeGreaterThan(0);
  });

  it('an assignment without a recorded decision (from before block B20) gets the analysis computed now', async () => {
    const booked = await book(r, { date: '2026-10-02', time: '19:00', partySize: 2, seat: tableSeat(r.s1) });
    await owner.query('DELETE FROM optimizer_decision WHERE reservation_id = $1', [booked.id]);
    const explanation = Explanation.parse((await get(`/assignments/${booked.assignment!.id}/explain`)).body);
    expect(explanation).toMatchObject({ source: 'now', decision: null, seat: { id: r.s1.id, label: 'S1' } });
    expect(explanation.candidates[0]).toMatchObject({ status: 'chosen', seat: { label: 'S1' } });
    expect(explanation.candidates.find((candidate) => candidate.seat.label === 'K1')).toMatchObject({
      status: 'feasible',
    });
  });

  it('an unknown or malformed assignment is 404', async () => {
    expect((await get('/assignments/00000000-0000-4000-8000-000000000000/explain')).status).toBe(404);
    expect((await get('/assignments/not-an-id/explain')).status).toBe(404);
  });
});

describe('the real outcome, when it happens (DR-86 d)', () => {
  it('arrival, seating, departure and the table the guest had', async () => {
    const booked = await book(r, { date: TODAY, time: '19:00', partySize: 4, seat: tableSeat(r.k1) });
    for (const visitStatus of ['seated', 'done'] as const) {
      const current = await reload(r, booked.id);
      const res = await post(`/reservations/${booked.id}/visit`, { visitStatus, version: current.version });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
    }
    const [decision] = await decisionsOf(booked.id);
    expect(decision!.outcome).toEqual({
      actualSeatId: r.k1.id,
      arrivedAt: clock.now().toISOString(),
      seatedAt: clock.now().toISOString(),
      departedAt: clock.now().toISOString(),
      finalStatus: 'finished',
    });
  });

  it('a no-show, and its restore undoes it', async () => {
    const booked = await book(r, { date: TODAY, time: '18:00', partySize: 2, seat: tableSeat(r.s2) });
    const noShow = await post(`/reservations/${booked.id}/no-show`, { version: booked.version });
    expect(noShow.status, JSON.stringify(noShow.body)).toBe(200);
    expect((await decisionsOf(booked.id))[0]!.outcome.finalStatus).toBe('no_show');
    const after = await reload(r, booked.id);
    const restored = await post(`/reservations/${booked.id}/restore`, { version: after.version });
    expect(restored.status, JSON.stringify(restored.body)).toBe(200);
    const decisions = await decisionsOf(booked.id);
    expect(decisions.every((decision) => decision.outcome.finalStatus === null)).toBe(true);
  });

  it('a cancellation', async () => {
    const booked = await book(r, { date: '2026-10-05', time: '19:00', partySize: 2, seat: tableSeat(r.s1) });
    expect((await post(`/reservations/${booked.id}/cancel`, { version: booked.version })).status).toBe(200);
    expect((await decisionsOf(booked.id))[0]!.outcome).toMatchObject({ finalStatus: 'cancelled', actualSeatId: null });
  });
});

describe('suggestions (OPT-005, OPT-006; acceptance 1)', () => {
  let web: Reservation;
  const DATE = '2026-10-06';

  it('come from the current plan with a reason, the gain and the event they answer; nothing changes', async () => {
    web = await wasteful(r, DATE, '19:00');
    const service = await recommendationsFor(DATE);
    expect(service).toMatchObject({ name: expect.any(String), unavailable: false, ignored: 0, cutoffPassed: false });
    expect(service.trigger).toMatchObject({ kind: 'cancel' });
    expect(service.recommendations).toHaveLength(1);
    const [suggestion] = service.recommendations;
    expect(suggestion).toMatchObject({
      planId: service.planId,
      reason: 'less-waste',
      moves: [{ reservationId: web.id, from: { id: web.seatId }, to: { id: r.s1.id } }],
    });
    expect(suggestion!.effect.total).toBeGreaterThan(0);
    expect(suggestion!.effect.components.find((component) => component.key === 'seatWaste')!.delta).toBeGreaterThan(0);
    expect(await reload(r, web.id)).toEqual(web);
  });

  it('ignoring one is recorded and hides it until the situation changes (DR-86 c)', async () => {
    const service = await recommendationsFor(DATE);
    const [suggestion] = service.recommendations;
    const res = await post('/assignments/recommendations/ignore', {
      planId: suggestion!.planId,
      optimizerVersion: suggestion!.optimizerVersion,
      date: DATE,
      serviceId: suggestion!.serviceId,
      trigger: service.trigger!.kind,
      moves: suggestion!.moves.map((move) => ({
        reservationId: move.reservationId,
        reservationVersion: move.reservationVersion,
        toSeatId: move.to.id,
      })),
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toEqual({ ignored: 1 });
    const hidden = await recommendationsFor(DATE);
    expect(hidden).toMatchObject({ planId: service.planId, ignored: 1, recommendations: [] });
    const decisions = await decisionsOf(web.id);
    expect(decisions.at(-1)).toMatchObject({
      kind: 'ignored',
      trigger: 'cancel',
      planId: service.planId,
      assignmentId: null,
      moves: [{ reservationId: web.id, toSeatId: r.s1.id }],
    });
    // Another booking in the service changes the situation: the suggestion may come back.
    await book(r, { date: DATE, time: '21:00', partySize: 4, seat: tableSeat(r.k2) });
    const back = await recommendationsFor(DATE);
    expect(back.planId).not.toBe(service.planId);
    expect(back.trigger).toMatchObject({ kind: 'booking' });
    expect(back.recommendations.map((suggestion) => suggestion.moves[0]!.reservationId)).toContain(web.id);
  });

  it('applied by a staff action through the plan application, recorded with the event it answered', async () => {
    const service = await recommendationsFor(DATE);
    const suggestion = service.recommendations.find((entry) => entry.moves[0]!.reservationId === web.id)!;
    const res = await post('/assignments/plan/apply', {
      planId: suggestion.planId,
      optimizerVersion: suggestion.optimizerVersion,
      date: DATE,
      serviceId: suggestion.serviceId,
      trigger: service.trigger!.kind,
      moves: suggestion.moves.map((move) => ({
        reservationId: move.reservationId,
        reservationVersion: move.reservationVersion,
        assignmentId: move.assignmentId,
        toSeatId: move.to.id,
      })),
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const decision = (await decisionsOf(web.id)).at(-1)!;
    expect(decision).toMatchObject({
      kind: 'assignment',
      trigger: 'booking',
      origin: 'optimizer',
      planId: suggestion.planId,
      optimizerVersion: suggestion.optimizerVersion,
      seat: { id: r.s1.id },
    });
    expect((await recommendationsFor(DATE)).recommendations).toEqual([]);
  });

  it('a day the restaurant is closed answers no services', async () => {
    await owner.query(
      `INSERT INTO service_exception (organisation_id, location_id, kind, date_from, date_to, applies_online, applies_counter, reason)
       VALUES ($1, $2, 'close', '2026-10-07', '2026-10-07', true, true, 'Dicht')`,
      [r.scope.organisationId, r.scope.locationId],
    );
    const res = await get('/assignments/recommendations?date=2026-10-07');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(RecommendationList.parse(res.body)).toEqual({ date: '2026-10-07', services: [] });
  });

  it('a malformed date is refused', async () => {
    const res = await get('/assignments/recommendations?date=7-10-2026');
    expect(res.status).toBe(422);
    expect(errorOf(res).code).toBe('VALIDATION_FAILED');
  });
});

describe('the decision log (OPT-009)', () => {
  it('pages oldest first, filters by reservation, and holds no personal data', async () => {
    const first = DecisionPage.parse((await get('/optimizer/decisions?from=2026-09-01&to=2026-12-31&limit=2')).body);
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    const second = DecisionPage.parse(
      (await get(`/optimizer/decisions?from=2026-09-01&to=2026-12-31&limit=2&cursor=${first.nextCursor}`)).body,
    );
    expect(second.items[0]!.occurredAt >= first.items[1]!.occurredAt).toBe(true);
    expect(second.items.map((item) => item.id)).not.toContain(first.items[1]!.id);
    const all = await get('/optimizer/decisions?from=2026-09-01&to=2026-12-31&limit=200');
    const text = JSON.stringify(all.body);
    expect(text).not.toContain('example.nl');
    expect(text).not.toContain('Online Gast');
  });

  it('a range ending before it starts, or a broken cursor, is refused', async () => {
    expect((await get('/optimizer/decisions?from=2026-10-02&to=2026-10-01')).status).toBe(422);
    expect((await get('/optimizer/decisions?from=2026-10-01&to=2026-10-02&cursor=bm9wZQ')).status).toBe(422);
  });
});

describe('beyond the time budget', () => {
  it('the service is marked unavailable, and the list still answers', async () => {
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
      const res = await staff.send('get', r.path('/assignments/recommendations?date=2026-10-06'));
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const service = RecommendationList.parse(res.body).services[0]!;
      expect(service).toMatchObject({ unavailable: true, planId: null, recommendations: [] });
    } finally {
      await slow.close();
    }
  });
});

describe('a guest past their arrival time (runs last: it moves the clock)', () => {
  it('is the trigger when nothing happened since', async () => {
    await book(r, { date: TODAY, time: '21:15', partySize: 2, seat: tableSeat(r.s1) });
    clock.advance(110 * 60_000); // 21:22, nobody arrived
    const service = await recommendationsFor(TODAY);
    expect(service.trigger).toMatchObject({ kind: 'late', at: null });
  });
});
