import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type {
  ApplyPlanRequest,
  DecisionPage,
  DecisionQuery,
  DecisionTrigger,
  Explanation,
  IgnoreRecommendationRequest,
  OptimizerDecision,
  PermissionKey,
  Plan,
  PlanMove,
  PlanRequest,
  PlanScore,
  Recommendation,
  RecommendationList,
  RecommendationQuery,
  RecommendationReason,
} from '@guestit/contracts';
import { addDays, boundaryInstant } from '@guestit/backend';
import type { Logger } from '@guestit/observability/node';
import { type Selectable, sql, type Transaction } from 'kysely';
import { ApiError, type ErrorDetail } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { LOGGER } from '../../observability/observability.module';
import { AssignmentService } from '../assignments/assignment.service';
import { type AuditActor, AuditWriter } from '../audit/audit-writer';
import { loadCapacitySettings, loadLiveBookings, toRuleSettings } from '../capacity/capacity-records';
import { CapacityService, type LockKey, lockKeys } from '../capacity/capacity.service';
import { type Seat, seatsOf, validateSeat, type World } from '../constraints/constraint-engine';
import { type LoadedWorld, loadWorld } from '../constraints/constraints.service';
import { loadReservation, loadReservations, type Reservation } from '../reservations/reservation-records';
import {
  type DayService,
  serviceAt,
  serviceKey,
  servicesOfDay,
  shortestStay,
  wallClock,
} from '../services/service-rules';
import { PermissionChecker } from '../tenancy/access';
import { ScopedRepository } from '../tenancy/scoped-repository';
import { typeAvailabilities } from '../reservation-types/reservation-type-records';
import { analyse } from './explanation';
import { effectiveConfig, type EffectiveOptimizerConfig } from './optimizer-config.service';
import { OPTIMIZER_VERSION, OptimizerTimeout, type PlannerResult, plan as runPlanner, scorer } from './planner';
import type { PlanItem } from './scoring';

/** The optimizer's time budget (acceptance 5): 2 s soft (logged), 5 s hard (503). */
export class OptimizerBudget {
  constructor(
    readonly softMs = 2_000,
    readonly hardMs = 5_000,
  ) {}
}

const MINUTE = 60_000;

/** Everything a plan or its application reads about one service. */
interface ServiceSnapshot {
  loaded: LoadedWorld;
  world: World;
  seats: Map<string, Seat>;
  day: DayService;
  from: Date;
  to: Date;
  cutoffAt: Date;
  cutoffPassed: boolean;
  config: EffectiveOptimizerConfig;
  reservations: Reservation[];
  /** FEAT-020: the zones each restricted reservation type may sit in. */
  typeZones: TypeZones;
}

/**
 * The optimizer (block B19; OPT-002..004; decision B11; ADR 0005; register
 * DR-85). `plan` reads one service and returns advice — it writes nothing.
 * `apply` is a staff action: under the capacity lock of every stay it
 * touches, it re-reads and re-validates every accepted move against the
 * whole new arrangement — reservation version, active assignment, lock,
 * state, cutoff, service, availability, capacity and every hard constraint —
 * and only then moves the tables through the one assignment service, in one
 * transaction. One deviation and nothing moves (409 STALE_PLAN). Only
 * provisional assignments and reservations without a table are planned
 * (DR-85 c); a final or locked assignment is never moved by it.
 */
@Injectable()
export class OptimizerService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(PermissionChecker) private readonly permissions: PermissionChecker,
    @Inject(CapacityService) private readonly capacity: CapacityService,
    @Inject(AssignmentService) private readonly assignments: AssignmentService,
    @Inject(OptimizerBudget) private readonly budget: OptimizerBudget,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {
    super(database);
  }

  async plan(scope: TenantContext, body: PlanRequest, actor: AuditActor): Promise<Plan> {
    await this.authorise(scope, actor, 'table.assign');
    const started = performance.now();
    const snapshot = await this.inScope(scope, (trx) => this.read(trx, scope, body));
    return this.compute(scope, body, snapshot, started).plan;
  }

  /**
   * The plan of one service from its snapshot (block B19), with what the
   * locks cost it (block B20, acceptance 2). Beyond the hard time budget:
   * 503 OPTIMIZER_UNAVAILABLE. The lock cost is a second, hypothetical run in
   * which the locked reservations may move; if the budget runs out there, the
   * plan is still returned with `lockCost: null`.
   */
  private compute(scope: TenantContext, body: PlanRequest, snapshot: ServiceSnapshot, started: number): Computed {
    const deadline = started + this.budget.hardMs;
    const { items, fixed, locked } = classify(snapshot);
    const input = {
      world: snapshot.world,
      service: { from: snapshot.from, to: snapshot.to },
      shortestStayMinutes: shortestStayOf(snapshot),
      weights: snapshot.config.weights,
      overBudget: () => performance.now() > deadline,
    };
    let result: PlannerResult;
    try {
      if (performance.now() > deadline) throw new OptimizerTimeout();
      result = runPlanner({ ...input, items: items.map((entry) => entry.item) });
    } catch (error) {
      if (!(error instanceof OptimizerTimeout)) throw error;
      this.logger.warn('optimizer over its hard time budget', {
        operation: 'optimizer.plan',
        outcome: 'timeout',
        locationId: scope.locationId,
        reservations: items.length,
        durationMs: Math.round(performance.now() - started),
      });
      throw unavailable();
    }
    const seatRef = (seatId: string) => {
      const seat = snapshot.seats.get(seatId)!;
      return { type: seat.kind, id: seat.seatId, label: seat.name };
    };
    // What the locks cost: the same search with the locked reservations free to move.
    let lockCost: number | null = null;
    const wouldMove = new Map<string, string>();
    if (locked.length > 0) {
      try {
        const freeInput = { ...input, items: [...items, ...locked].map((entry) => entry.item) };
        const free = runPlanner(freeInput);
        const held = new Map(result.items.map((item, index) => [item.reservationId, result.seats[index] ?? null]));
        lockCost = Math.max(0, round(free.score.total - scorer(freeInput)(held).total));
        const lockedIds = new Set(locked.map((entry) => entry.item.reservationId));
        free.items.forEach((item, index) => {
          const seat = free.seats[index];
          if (lockedIds.has(item.reservationId) && seat && seat !== item.currentSeatId) {
            wouldMove.set(item.reservationId, seat);
          }
        });
      } catch (error) {
        if (!(error instanceof OptimizerTimeout)) throw error;
      }
    }
    const durationMs = Math.round(performance.now() - started);
    this.logger.info('optimizer plan', {
      operation: 'optimizer.plan',
      outcome: durationMs > this.budget.softMs ? 'slow' : 'ok',
      locationId: scope.locationId,
      reservations: items.length,
      durationMs,
    });
    const byId = new Map(items.map((entry) => [entry.item.reservationId, entry]));
    const moves: Plan['moves'] = [];
    let unchanged = 0;
    result.items.forEach((item, index) => {
      const to = result.seats[index];
      if (!to) return;
      if (to === item.currentSeatId) {
        unchanged++;
        return;
      }
      moves.push({
        reservationId: item.reservationId,
        reservationVersion: byId.get(item.reservationId)!.item.version,
        assignmentId: item.assignmentId,
        from: item.currentSeatId ? seatRef(item.currentSeatId) : null,
        to: seatRef(to),
        partySize: item.candidate.partySize,
      });
    });
    const plan: Plan = {
      planId: planIdOf(scope, body, snapshot, result.items),
      optimizerVersion: OPTIMIZER_VERSION,
      date: body.date,
      serviceId: body.serviceId,
      cutoffAt: snapshot.cutoffAt.toISOString(),
      cutoffPassed: snapshot.cutoffPassed,
      weights: snapshot.config.weights,
      score: result.score,
      current: result.current,
      firstFit: result.firstFit,
      moves,
      unchanged,
      fixed: fixed.map((entry) => ({
        ...entry,
        wouldMoveTo: wouldMove.has(entry.reservationId) ? seatRef(wouldMove.get(entry.reservationId)!) : null,
      })),
      unseated: result.unseated,
      lockCost,
    };
    const planned = { ...input, items: items.map((entry) => entry.item) };
    let score: Computed['score'] | undefined;
    return { plan, result, snapshot, score: (seats) => (score ??= scorer(planned))(seats) };
  }

  /**
   * Suggestions for every service of a date (block B20; OPT-005, OPT-006;
   * DR-86 a): the current plan of each service as moves with a reason and
   * the gain of applying them alone, and the last event they answer. Moves
   * that only work together (a swap, a chain) form one suggestion. Ignored
   * suggestions stay hidden while the plan is the same (DR-86 c). Read only.
   */
  async recommendations(
    scope: TenantContext,
    query: RecommendationQuery,
    actor: AuditActor,
  ): Promise<RecommendationList> {
    await this.authorise(scope, actor, 'table.assign');
    const started = performance.now();
    return this.inScope(scope, async (trx) => {
      const loaded = await loadWorld(trx, scope, query.date, []);
      const days = servicesOfDay(query.date, loaded.world.services, loaded.world.exceptions).filter(
        (day) => !day.closed,
      );
      const services: RecommendationList['services'] = [];
      for (const day of days) {
        const body = { date: query.date, serviceId: day.service.id };
        const snapshot = await this.read(trx, scope, body);
        const trigger = await this.lastTrigger(trx, scope, query.date, snapshot);
        let computed: Computed;
        try {
          computed = this.compute(scope, body, snapshot, started);
        } catch (error) {
          if (!(error instanceof ApiError) || error.code !== 'OPTIMIZER_UNAVAILABLE') throw error;
          services.push({
            serviceId: day.service.id,
            name: day.service.name,
            planId: null,
            cutoffPassed: snapshot.cutoffPassed,
            trigger,
            recommendations: [],
            ignored: 0,
            lockCost: null,
            unavailable: true,
          });
          continue;
        }
        const { plan, result } = computed;
        const ignoredKeys = await this.ignoredMoves(trx, scope, plan.planId);
        const current = new Map(snapshot.reservations.map((reservation) => [reservation.id, reservation]));
        const recommendations: Recommendation[] = [];
        let ignored = 0;
        for (const group of groupsOf(snapshot, current, plan.moves)) {
          if (group.every((move) => ignoredKeys.has(`${move.reservationId}|${move.to.id}`))) {
            ignored++;
            continue;
          }
          const score = computed.score(new Map(group.map((move) => [move.reservationId, move.to.id])));
          const deltas = score.components.map((component, index) => ({
            key: component.key,
            delta: round(component.contribution - result.current.components[index]!.contribution),
          }));
          recommendations.push({
            id: createHash('sha256')
              .update(JSON.stringify([plan.planId, group.map((move) => [move.reservationId, move.to.id])]))
              .digest('hex')
              .slice(0, 32),
            planId: plan.planId,
            optimizerVersion: plan.optimizerVersion,
            date: plan.date,
            serviceId: plan.serviceId,
            moves: group,
            reason: reasonOf(group, deltas),
            effect: {
              total: round(score.total - result.current.total),
              components: deltas.filter((d) => d.delta !== 0),
            },
          });
        }
        recommendations.sort(
          (a, b) => b.effect.total - a.effect.total || compare(a.moves[0]!.reservationId, b.moves[0]!.reservationId),
        );
        services.push({
          serviceId: day.service.id,
          name: day.service.name,
          planId: plan.planId,
          cutoffPassed: plan.cutoffPassed,
          trigger,
          recommendations,
          ignored,
          lockCost: plan.lockCost,
          unavailable: false,
        });
      }
      return { date: query.date, services };
    });
  }

  /**
   * Records that staff ignored a suggestion (block B20; OPT-006; DR-86 c): one
   * decision-log row per move and an audit event. Nothing else changes.
   */
  async ignore(
    scope: TenantContext,
    body: IgnoreRecommendationRequest,
    actor: AuditActor,
  ): Promise<{ ignored: number }> {
    await this.authorise(scope, actor, 'table.assign');
    const location = locationOf(scope);
    const ids = [...new Set(body.moves.map((move) => move.reservationId))];
    if (ids.length !== body.moves.length) {
      throw ApiError.validation([{ field: 'moves', code: 'duplicate' }]);
    }
    return this.inScope(scope, async (trx) => {
      const known = await loadReservations(trx, location, ids);
      if (known.length !== ids.length) throw ApiError.notFound();
      const now = this.clock.now();
      const moves = body.moves.map((move) => ({ ...move }));
      await trx
        .insertInto('optimizer_decision')
        .values(
          body.moves.map((move) => ({
            organisation_id: scope.organisationId,
            location_id: location,
            occurred_at: now,
            kind: 'ignored',
            trigger: body.trigger,
            origin: null,
            reservation_id: move.reservationId,
            reservation_version: move.reservationVersion,
            assignment_id: null,
            seat_json: null,
            plan_id: body.planId,
            optimizer_version: body.optimizerVersion,
            moves_json: JSON.stringify(moves),
            actor_type: actor.actorType,
            actor_id: actor.actorId,
          })),
        )
        .execute();
      await this.record(trx, scope, actor, 'optimizer.recommendation_ignored', 'optimizer_plan', body.planId, {
        before: undefined,
        after: { date: body.date, serviceId: body.serviceId, trigger: body.trigger, moves },
      });
      return { ignored: body.moves.length };
    });
  }

  /**
   * Why this table (block B20; OPT-008; acceptance 3): the decision recorded
   * with the assignment, or — for an assignment from before block B20 — the
   * same analysis computed now.
   */
  async explain(scope: TenantContext, assignmentId: string, actor: AuditActor): Promise<Explanation> {
    await this.authorise(scope, actor, 'reservation.read');
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const assignment = await trx
        .selectFrom('table_assignment')
        .select(['id', 'reservation_id', 'table_id', 'combination_id', 'origin'])
        .where('location_id', '=', location)
        .where('id', '=', assignmentId)
        .executeTakeFirst();
      if (!assignment) throw ApiError.notFound();
      const config = await effectiveConfig(trx, scope.organisationId, location);
      const row = await trx
        .selectFrom('optimizer_decision')
        .selectAll()
        .where('location_id', '=', location)
        .where('assignment_id', '=', assignmentId)
        .orderBy('occurred_at', 'desc')
        .executeTakeFirst();
      if (row) {
        const decision = decisionOf(row);
        return {
          assignmentId,
          reservationId: assignment.reservation_id,
          source: 'recorded' as const,
          decision,
          seat: decision.seat!,
          origin: assignment.origin as Explanation['origin'],
          candidates: decision.candidates,
          constraints: decision.constraints,
          weights: decision.scores.weights ?? config.weights,
        };
      }
      const reservation = await loadReservation(trx, location, assignment.reservation_id);
      if (!reservation) throw ApiError.notFound();
      const { world, typeZones } = await this.liveWorld(trx, scope, reservation.date);
      const seatId = assignment.table_id ?? assignment.combination_id!;
      const analysis = analyse(
        world,
        candidateOf(reservation, typeZones),
        seatId,
        [...new Set([...reservation.preferredAttributes, ...reservation.requiredAttributes])],
        config.weights,
      );
      const seat = seatsOf(world).find((entry) => entry.seatId === seatId);
      return {
        assignmentId,
        reservationId: reservation.id,
        source: 'now' as const,
        decision: null,
        seat: { type: assignment.table_id ? 'table' : 'combination', id: seatId, label: seat?.name ?? '' },
        origin: assignment.origin as Explanation['origin'],
        candidates: analysis.candidates,
        constraints: analysis.constraints,
        weights: config.weights,
      };
    });
  }

  /** The decision log (block B20; OPT-009): by the reservations' business dates, oldest first, paged. */
  async decisions(scope: TenantContext, query: DecisionQuery, actor: AuditActor): Promise<DecisionPage> {
    await this.authorise(scope, actor, 'audit.read');
    if (query.to < query.from) throw ApiError.validation([{ field: 'to', code: 'before-from' }]);
    const location = locationOf(scope);
    const after = query.cursor ? cursorOf(query.cursor) : null;
    return this.inScope(scope, async (trx) => {
      let select = trx
        .selectFrom('optimizer_decision as d')
        .innerJoin('reservation as r', 'r.id', 'd.reservation_id')
        .selectAll('d')
        .where('d.location_id', '=', location)
        .where('r.location_id', '=', location)
        .where('r.business_date', '>=', sql<Date>`${query.from}::date`)
        .where('r.business_date', '<=', sql<Date>`${query.to}::date`);
      if (query.reservationId) select = select.where('d.reservation_id', '=', query.reservationId);
      if (after) {
        select = select.where((eb) =>
          eb.or([
            eb('d.occurred_at', '>', after.at),
            eb.and([eb('d.occurred_at', '=', after.at), eb('d.id', '>', after.id)]),
          ]),
        );
      }
      const rows = await select
        .orderBy('d.occurred_at')
        .orderBy('d.id')
        .limit(query.limit + 1)
        .execute();
      const page = rows.slice(0, query.limit);
      const last = page.at(-1);
      return {
        items: page.map(decisionOf),
        nextCursor:
          rows.length > query.limit && last
            ? Buffer.from(JSON.stringify([new Date(last.occurred_at).toISOString(), last.id])).toString('base64url')
            : null,
      };
    });
  }

  async apply(
    scope: TenantContext,
    body: ApplyPlanRequest,
    actor: AuditActor,
  ): Promise<{ planId: string; applied: number; reservations: Reservation[] }> {
    await this.authorise(scope, actor, 'table.assign');
    if (body.optimizerVersion !== OPTIMIZER_VERSION) {
      throw stalePlan([{ field: 'optimizerVersion', code: 'optimizer-version' }]);
    }
    const seen = new Set<string>();
    const duplicates: ErrorDetail[] = [];
    body.moves.forEach((move, index) => {
      if (seen.has(move.reservationId)) duplicates.push({ field: `moves.${index}.reservationId`, code: 'duplicate' });
      seen.add(move.reservationId);
    });
    if (duplicates.length > 0) throw ApiError.validation(duplicates);
    const location = locationOf(scope);
    const ids = body.moves.map((move) => move.reservationId);
    return this.inScope(scope, async (trx) => {
      // 1. Lock the capacity domain of every stay that moves (ADR 0003), before reading anything live.
      const loaded = await loadWorld(trx, scope, body.date, []);
      dayOf(loaded, body);
      const known = await loadReservations(trx, location, ids);
      if (known.length !== ids.length) throw ApiError.notFound();
      const keys = new Map<string, LockKey>();
      for (const reservation of known) {
        const start = new Date(reservation.startAt);
        for (const key of lockKeys(loaded, reservation.date, reservation.time, start, reservation.durationMinutes)) {
          keys.set(`${key.serviceDay}|${key.serviceRef}`, key);
        }
      }
      await this.capacity.lock(
        trx,
        scope,
        [...keys.values()].sort((a, b) => compare(a.serviceDay, b.serviceDay) || compare(a.serviceRef, b.serviceRef)),
      );
      // 2. Re-read under the lock: the reservations (rows locked, in id order) and the live world.
      const current = new Map<string, Reservation>();
      for (const id of [...ids].sort(compare)) {
        const row = await loadReservation(trx, location, id, { forUpdate: true });
        if (!row) throw ApiError.notFound();
        current.set(id, row);
      }
      const snapshot = await this.read(trx, scope, body);
      // 3. Every move as the plan gave it: same version, same assignment, still movable, same service.
      const details: ErrorDetail[] = [];
      body.moves.forEach((move, index) => {
        const reservation = current.get(move.reservationId)!;
        const field = `moves.${index}`;
        if (reservation.version !== move.reservationVersion) details.push({ field, code: 'version' });
        if (reservation.bookingStatus !== 'confirmed' || reservation.visitStatus !== 'expected') {
          details.push({ field, code: 'status' });
        }
        if ((reservation.assignment?.id ?? null) !== move.assignmentId) details.push({ field, code: 'assignment' });
        if (reservation.assignment?.locked) details.push({ field, code: 'locked' });
        else if (reservation.assignment?.state === 'final') details.push({ field, code: 'final' });
        else if (reservation.assignment && snapshot.cutoffPassed) details.push({ field, code: 'cutoff' });
        if (serviceOf(snapshot.loaded, reservation) !== `${body.date}|${body.serviceId}`) {
          details.push({ field, code: 'service' });
        }
        if (!snapshot.seats.has(move.toSeatId)) details.push({ field, code: 'seat' });
        else if (move.toSeatId === reservation.seatId) details.push({ field, code: 'unchanged' });
      });
      if (details.length > 0) throw stalePlan(details);
      // 4. The whole new arrangement through the constraint engine: each move with every other at its new seat.
      const target = new Map(body.moves.map((move) => [move.reservationId, move.toSeatId]));
      const world = arranged(snapshot, current, target);
      body.moves.forEach((move, index) => {
        const reservation = current.get(move.reservationId)!;
        const verdict = validateSeat(world, candidateOf(reservation, snapshot.typeZones), move.toSeatId);
        if (!verdict.ok) {
          for (const code of [...verdict.candidateReasons, ...verdict.reasons]) {
            details.push({ field: `moves.${index}`, code });
          }
        }
      });
      if (details.length > 0) throw stalePlan(details);
      // 5. Write: free every moving table first, then seat each, all through the assignment service.
      const now = this.clock.now();
      const scoped = { ...scope, locationId: location };
      for (const move of body.moves) {
        if (current.get(move.reservationId)!.seatId) {
          await this.assignments.release(trx, scoped, move.reservationId, now);
        }
      }
      const state = snapshot.cutoffPassed ? 'final' : 'provisional';
      for (const move of body.moves) {
        const reservation = current.get(move.reservationId)!;
        const seat = snapshot.seats.get(move.toSeatId)!;
        const start = new Date(reservation.startAt);
        try {
          await this.assignments.assign(trx, scoped, {
            reservationId: reservation.id,
            seat: { kind: seat.kind, id: seat.seatId, tableIds: seat.tableIds },
            startsAt: start,
            endsAt: new Date(start.getTime() + reservation.durationMinutes * MINUTE),
            turnMinutes: snapshot.loaded.world.turnMinutes,
            origin: 'optimizer',
            createdBy: actor.actorId,
            plan: { id: body.planId, optimizerVersion: OPTIMIZER_VERSION, state },
            // The decision log (block B20; DR-86 b): the seats as the whole new arrangement left them.
            decision: {
              trigger: body.trigger ?? 'replan',
              actorType: actor.actorType,
              seatLabel: seat.name,
              analysis: analyse(
                world,
                candidateOf(reservation, snapshot.typeZones),
                seat.seatId,
                [...new Set([...reservation.preferredAttributes, ...reservation.requiredAttributes])],
                snapshot.config.weights,
              ),
              weights: snapshot.config.weights,
              at: now,
            },
          });
        } catch (error) {
          // The exclusion constraint saw an occupancy the lock did not cover: nothing is written.
          if ((error as { code?: string }).code === '23P01') {
            throw stalePlan([{ field: 'moves', code: 'occupied' }]);
          }
          throw error;
        }
        await trx
          .updateTable('reservation')
          .set((eb) => ({ version: eb('version', '+', 1), zone_id: seat.zoneId }))
          .where('location_id', '=', location)
          .where('id', '=', reservation.id)
          .execute();
        await this.record(trx, scope, actor, 'reservation.update', 'reservation', reservation.id, {
          before: { seatId: reservation.seatId, zoneId: reservation.zoneId },
          after: { seatId: seat.seatId, zoneId: seat.zoneId, planId: body.planId },
        });
      }
      await this.record(trx, scope, actor, 'optimizer.plan_applied', 'optimizer_plan', body.planId, {
        before: undefined,
        after: {
          date: body.date,
          serviceId: body.serviceId,
          optimizerVersion: OPTIMIZER_VERSION,
          moves: body.moves.length,
          state,
          reservationIds: ids,
        },
      });
      return {
        planId: body.planId,
        applied: body.moves.length,
        reservations: await loadReservations(trx, location, ids),
      };
    });
  }

  /** The service's world, reservations and configuration, in the caller's transaction. */
  private async read(trx: Transaction<DB>, scope: TenantContext, body: PlanRequest): Promise<ServiceSnapshot> {
    const location = locationOf(scope);
    const loaded = await loadWorld(trx, scope, body.date, []);
    const day = dayOf(loaded, body);
    const from = instantOf(body.date, day.from, loaded.timeZone);
    const to = instantOf(body.date, day.to, loaded.timeZone);
    const now = this.clock.now();
    const { live, world, config, typeZones } = await this.liveAround(trx, scope, loaded, body.date);
    const key = `${body.date}|${body.serviceId}`;
    const ids = live.bookings.filter((booking) => booking.serviceKey === key).map((booking) => booking.id);
    const reservations = await loadReservations(trx, location, ids);
    const cutoffAt = new Date(from.getTime() - config.cutoffMinutes * MINUTE);
    return {
      loaded,
      world,
      seats: new Map(seatsOf(world).map((seat) => [seat.seatId, seat])),
      day,
      from,
      to,
      cutoffAt,
      cutoffPassed: now.getTime() >= cutoffAt.getTime(),
      config,
      reservations,
      typeZones,
    };
  }

  /** The live world of a date (every booking of the surrounding days), for an explanation computed now. */
  private async liveWorld(
    trx: Transaction<DB>,
    scope: TenantContext,
    date: string,
  ): Promise<{ world: World; typeZones: TypeZones }> {
    const loaded = await loadWorld(trx, scope, date, []);
    return this.liveAround(trx, scope, loaded, date);
  }

  private async liveAround(trx: Transaction<DB>, scope: TenantContext, loaded: LoadedWorld, date: string) {
    const location = locationOf(scope);
    const { services, exceptions } = loaded.world;
    const now = this.clock.now();
    const [settings, live, config, types] = await Promise.all([
      loadCapacitySettings(trx, location),
      loadLiveBookings(
        trx,
        location,
        loaded.timeZone,
        services,
        exceptions,
        {
          from: boundaryInstant(addDays(date, -2), '00:00', loaded.timeZone),
          to: boundaryInstant(addDays(date, 3), '00:00', loaded.timeZone),
        },
        now,
      ),
      effectiveConfig(trx, scope.organisationId, location),
      typeAvailabilities(trx, location),
    ]);
    const typeZones: TypeZones = new Map(
      [...types].filter(([, rule]) => rule.zoneIds.length > 0).map(([id, rule]) => [id, rule.zoneIds]),
    );
    const world: World = {
      ...loaded.world,
      occupancies: live.occupancies,
      capacity: { settings: toRuleSettings(settings), bookings: live.bookings },
    };
    return { live, world, config, typeZones };
  }

  /** Moves staff ignored under this plan (DR-86 c), as `reservationId|toSeatId`. */
  private async ignoredMoves(trx: Transaction<DB>, scope: TenantContext, planId: string): Promise<Set<string>> {
    const rows = await trx
      .selectFrom('optimizer_decision')
      .select(['reservation_id', 'moves_json'])
      .where('location_id', '=', locationOf(scope))
      .where('kind', '=', 'ignored')
      .where('plan_id', '=', planId)
      .execute();
    const keys = new Set<string>();
    for (const row of rows) {
      const moves = (typeof row.moves_json === 'string' ? JSON.parse(row.moves_json) : row.moves_json) as {
        reservationId: string;
        toSeatId: string;
      }[];
      for (const move of moves ?? []) {
        if (move.reservationId === row.reservation_id) keys.add(`${move.reservationId}|${move.toSeatId}`);
      }
    }
    return keys;
  }

  /**
   * The last event in this service that suggestions answer (OPT-005; DR-86 a):
   * a booking, walk-in, cancellation, no-show or staff change of one of its
   * reservations, or a table block over it — whichever came last; a guest who
   * is past their arrival time and not here counts when nothing happened
   * since.
   */
  private async lastTrigger(
    trx: Transaction<DB>,
    scope: TenantContext,
    date: string,
    snapshot: ServiceSnapshot,
  ): Promise<ServiceTrigger> {
    const location = locationOf(scope);
    const event = await trx
      .selectFrom('audit_event as a')
      .innerJoin('reservation as r', 'r.id', 'a.entity_id')
      .select(['a.action', 'a.occurred_at', 'a.entity_id', 'r.source'])
      .where('a.location_id', '=', location)
      .where('a.entity_type', '=', 'reservation')
      .where('a.action', 'in', [...TRIGGER_ACTIONS.keys()])
      .where('r.location_id', '=', location)
      .where('r.business_date', '=', sql<Date>`${date}::date`)
      .where('r.start_at', '>=', snapshot.from)
      .where('r.start_at', '<=', snapshot.to)
      .orderBy('a.occurred_at', 'desc')
      .orderBy('a.id', 'desc')
      .limit(1)
      .executeTakeFirst();
    const block = await trx
      .selectFrom('table_block')
      .select(['created_at'])
      .where('location_id', '=', location)
      .where('starts_at', '<', snapshot.to)
      .where('ends_at', '>', snapshot.from)
      .orderBy('created_at', 'desc')
      .limit(1)
      .executeTakeFirst();
    const candidates: { kind: DecisionTrigger; at: Date; reservationId: string | null }[] = [];
    if (event) {
      const kind =
        event.action === 'reservation.create'
          ? event.source === 'walkin'
            ? 'walk_in'
            : 'booking'
          : TRIGGER_ACTIONS.get(event.action)!;
      candidates.push({ kind, at: new Date(event.occurred_at), reservationId: event.entity_id });
    }
    if (block) candidates.push({ kind: 'block', at: new Date(block.created_at), reservationId: null });
    candidates.sort((a, b) => b.at.getTime() - a.at.getTime());
    const last = candidates[0] ?? null;
    const now = this.clock.now().getTime();
    const late = snapshot.reservations
      .filter(
        (reservation) =>
          reservation.bookingStatus === 'confirmed' &&
          reservation.visitStatus === 'expected' &&
          new Date(reservation.startAt).getTime() < now,
      )
      .sort((a, b) => compare(b.startAt, a.startAt) || compare(a.id, b.id))[0];
    if (late && (!last || new Date(late.startAt).getTime() > last.at.getTime())) {
      return { kind: 'late', at: null, reservationId: late.id };
    }
    return last ? { kind: last.kind, at: last.at.toISOString(), reservationId: last.reservationId } : null;
  }

  private async authorise(scope: TenantContext, actor: AuditActor, permission: PermissionKey): Promise<void> {
    if (actor.actorType !== 'staff' || !actor.actorId) throw ApiError.forbidden();
    const decision = await this.permissions.decide(actor.actorId, permission, {
      organisationId: scope.organisationId,
      locationId: locationOf(scope),
    });
    if (decision === 'out_of_scope') throw ApiError.notFound();
    if (decision !== 'granted') throw ApiError.forbidden();
  }

  private record(
    trx: Transaction<DB>,
    scope: TenantContext,
    actor: AuditActor,
    action: string,
    entityType: string,
    entityId: string,
    change: { before: Record<string, unknown> | undefined; after: Record<string, unknown> },
  ): Promise<void> {
    return this.audit.tenant(
      trx,
      {
        organisationId: scope.organisationId,
        locationId: locationOf(scope),
        ...actor,
        action,
        entityType,
        entityId,
        before: change.before,
        after: change.after,
      },
      this.clock.now(),
    );
  }
}

/**
 * Which reservations of the service the plan may seat or move (DR-85 c):
 * confirmed, not yet arrived, and either without a table or on a provisional,
 * unlocked one before the cutoff. The rest stay where they are.
 */
function classify(snapshot: ServiceSnapshot): {
  items: { item: PlanItem }[];
  fixed: Omit<Plan['fixed'][number], 'wouldMoveTo'>[];
  /** Locked reservations that could otherwise be planned: the lock cost frees them (block B20). */
  locked: { item: PlanItem }[];
} {
  const items: { item: PlanItem }[] = [];
  const fixed: Omit<Plan['fixed'][number], 'wouldMoveTo'>[] = [];
  const locked: { item: PlanItem }[] = [];
  for (const reservation of snapshot.reservations) {
    const assignment = reservation.assignment;
    const eligible = reservation.bookingStatus === 'confirmed' && reservation.visitStatus === 'expected';
    const movable =
      eligible &&
      (assignment === null || (assignment.state === 'provisional' && !assignment.locked && !snapshot.cutoffPassed));
    const item: PlanItem = {
      reservationId: reservation.id,
      version: reservation.version,
      assignmentId: assignment?.id ?? null,
      currentSeatId: reservation.seatId,
      zoneId: reservation.zoneId,
      candidate: candidateOf(reservation, snapshot.typeZones),
      wanted: [...new Set([...reservation.preferredAttributes, ...reservation.requiredAttributes])],
    };
    if (movable) {
      items.push({ item });
    } else if (reservation.seatId && assignment) {
      if (eligible && assignment.locked) locked.push({ item });
      fixed.push({
        reservationId: reservation.id,
        seatId: reservation.seatId,
        why: assignment.locked ? 'locked' : assignment.state === 'final' ? 'final' : 'cutoff',
      });
    }
  }
  fixed.sort((a, b) => compare(a.reservationId, b.reservationId));
  return { items, fixed, locked };
}

interface Computed {
  plan: Plan;
  result: PlannerResult;
  snapshot: ServiceSnapshot;
  /** The score of the planned reservations at the given seats (the others where they are). */
  score: (seats: ReadonlyMap<string, string | null>) => PlanScore;
}

type ServiceTrigger = RecommendationList['services'][number]['trigger'];

/** Reservation audit actions that suggestions answer, and the trigger each stands for (a create is decided by its source). */
const TRIGGER_ACTIONS = new Map<string, DecisionTrigger>([
  ['reservation.create', 'booking'],
  ['reservation.cancel', 'cancel'],
  ['reservation.no_show', 'no_show'],
  ['reservation.update', 'manual'],
  ['reservation.restore', 'manual'],
  ['reservation.visit', 'manual'],
]);

const round = (value: number) => Math.round(value * 10_000) / 10_000 || 0;

function unavailable(): ApiError {
  return new ApiError(
    HttpStatus.SERVICE_UNAVAILABLE,
    'server',
    'OPTIMIZER_UNAVAILABLE',
    'No plan within the time budget; assign tables by hand.',
  );
}

/**
 * The plan's moves as suggestions that can each be applied alone: a move is
 * its own suggestion when the arrangement with only that move is valid;
 * otherwise the moves whose current tables stand in its way join it (a swap,
 * a chain), until the group is valid. If no such group exists, the remaining
 * moves form one suggestion — the plan itself.
 */
function groupsOf(snapshot: ServiceSnapshot, current: Map<string, Reservation>, moves: PlanMove[]): PlanMove[][] {
  const tablesOf = (seatId: string) => snapshot.seats.get(seatId)?.tableIds ?? [];
  const valid = (group: PlanMove[]) => {
    const world = arranged(snapshot, current, new Map(group.map((move) => [move.reservationId, move.to.id])));
    return group.filter(
      (move) => !validateSeat(world, candidateOf(current.get(move.reservationId)!, snapshot.typeZones), move.to.id).ok,
    );
  };
  const remaining = [...moves];
  const groups: PlanMove[][] = [];
  while (remaining.length > 0) {
    const group = [remaining.shift()!];
    for (;;) {
      const failing = valid(group);
      if (failing.length === 0) break;
      const wanted = new Set(failing.flatMap((move) => tablesOf(move.to.id)));
      const needed = remaining.filter((move) => move.from && tablesOf(move.from.id).some((id) => wanted.has(id)));
      const add = needed.length > 0 ? needed : [...remaining];
      if (add.length === 0) break;
      for (const move of add) remaining.splice(remaining.indexOf(move), 1);
      group.push(...add);
    }
    groups.push(group);
  }
  return groups;
}

const REASON_BY_COMPONENT: Partial<Record<string, RecommendationReason>> = {
  seatWaste: 'less-waste',
  combinationCost: 'fewer-combinations',
  fragmentation: 'less-fragmentation',
  futureValue: 'keeps-capacity',
  guestPreference: 'preference',
};

/** The suggestion's main reason: seating someone without a table, else the component that gains most. */
function reasonOf(group: PlanMove[], deltas: { key: string; delta: number }[]): RecommendationReason {
  if (group.some((move) => move.from === null)) return 'seat-unassigned';
  const best = deltas
    .filter((delta) => REASON_BY_COMPONENT[delta.key] && delta.delta > 0)
    .sort((a, b) => b.delta - a.delta)[0];
  return best ? REASON_BY_COMPONENT[best.key]! : 'less-waste';
}

function cursorOf(cursor: string): { at: Date; id: string } {
  try {
    const [at, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as [string, string];
    const date = new Date(at);
    if (Number.isNaN(date.getTime()) || typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) throw new Error();
    return { at: date, id };
  } catch {
    throw ApiError.validation([{ field: 'cursor', code: 'invalid' }]);
  }
}

type DecisionRow = Selectable<DB['optimizer_decision']>;

const json = <T>(value: unknown): T => (typeof value === 'string' ? JSON.parse(value) : value) as T;
const iso = (value: Date | string | null) => (value ? new Date(value).toISOString() : null);

/** Reasons as stored; an ignored suggestion stores none. */
function constraintsOf(value: unknown): OptimizerDecision['constraints'] {
  const stored = json<Partial<OptimizerDecision['constraints']>>(value) ?? {};
  return { candidateReasons: stored.candidateReasons ?? [], overridden: stored.overridden ?? [] };
}

/** A decision-log row as the API shows it. */
function decisionOf(row: DecisionRow): OptimizerDecision {
  const scores = json<{ weights?: OptimizerDecision['scores']['weights']; chosen?: number | null }>(row.scores_json);
  return {
    id: row.id,
    occurredAt: new Date(row.occurred_at).toISOString(),
    kind: row.kind as OptimizerDecision['kind'],
    trigger: row.trigger as DecisionTrigger,
    origin: (row.origin as OptimizerDecision['origin']) ?? null,
    reservationId: row.reservation_id,
    reservationVersion: row.reservation_version,
    assignmentId: row.assignment_id,
    seat: row.seat_json ? json<OptimizerDecision['seat']>(row.seat_json) : null,
    planId: row.plan_id,
    optimizerVersion: row.optimizer_version,
    mode: 'advice',
    candidates: json<OptimizerDecision['candidates']>(row.candidates_json),
    constraints: constraintsOf(row.constraints_json),
    scores: { weights: scores.weights ?? null, chosen: scores.chosen ?? null },
    moves: row.moves_json ? json<NonNullable<OptimizerDecision['moves']>>(row.moves_json) : null,
    predictedDurationMinutes: row.predicted_duration_min,
    predictionIds: row.prediction_ids,
    confidence: row.confidence === null ? null : Number(row.confidence),
    staffOverride: row.staff_override,
    overrideReason: row.override_reason,
    actorType: row.actor_type as OptimizerDecision['actorType'],
    outcome: {
      actualSeatId: row.actual_table_id ?? row.actual_combination_id,
      arrivedAt: iso(row.actual_arrival_at),
      seatedAt: iso(row.actual_seated_at),
      departedAt: iso(row.actual_departed_at),
      finalStatus: (row.final_status as OptimizerDecision['outcome']['finalStatus']) ?? null,
    },
  };
}

/** FEAT-020: by reservation type, the zones it may sit in; a type without a zone rule has no entry. */
type TypeZones = Map<string, string[]>;

/**
 * A reservation as the engine's candidate. FEAT-020: only its type's zone
 * rule applies — the optimizer moves tables, never the arrival, so the day and
 * time rules judge new bookings and moves by staff, not a booking already made
 * (PRODUCT-DECISIONS § 6).
 */
function candidateOf(reservation: Reservation, typeZones: TypeZones): PlanItem['candidate'] {
  const zoneIds = reservation.reservationTypeId ? typeZones.get(reservation.reservationTypeId) : undefined;
  return {
    ...(zoneIds ? { typeRule: { zoneIds, days: [] } } : {}),
    reservationId: reservation.id,
    date: reservation.date,
    time: reservation.time,
    startsAt: new Date(reservation.startAt),
    durationMinutes: reservation.durationMinutes,
    partySize: reservation.partySize,
    channel: reservation.channel,
    requiredAttributes: reservation.requiredAttributes,
    // DR-191 (A): the service's zones never push a booking out of the zone it already sits in.
    keepZoneId: reservation.zoneId,
    // DR-207: nor away from a table staff gave the party on purpose.
    ...(reservation.seatId ? { keepSeat: { seatId: reservation.seatId, partySize: reservation.partySize } } : {}),
  };
}

/** The live world with every moved reservation at its new seat (and zone). */
function arranged(snapshot: ServiceSnapshot, current: Map<string, Reservation>, target: Map<string, string>): World {
  const { world, seats } = snapshot;
  const occupancies = world.occupancies.filter((occupancy) => !target.has(occupancy.reservationId));
  for (const [id, seatId] of target) {
    const reservation = current.get(id)!;
    const start = new Date(reservation.startAt);
    occupancies.push({
      reservationId: id,
      seatId,
      startsAt: start,
      endsAt: new Date(start.getTime() + reservation.durationMinutes * MINUTE),
    });
  }
  const bookings = (world.capacity?.bookings ?? []).map((booking) => {
    const seatId = target.get(booking.id);
    return seatId ? { ...booking, seatId, zoneId: seats.get(seatId)!.zoneId } : booking;
  });
  return { ...world, occupancies, capacity: { ...world.capacity!, bookings } };
}

/** The shortest stay a new booking at this service would get: shorter free gaps are fragmentation. */
function shortestStayOf(snapshot: ServiceSnapshot): number {
  const start = wallClock(snapshot.day.serviceDay, snapshot.day.from);
  const largest = Math.max(2, ...snapshot.world.tables.map((table) => table.seats));
  return shortestStay(snapshot.loaded.stay, largest, start.date, start.time);
}

function dayOf(loaded: LoadedWorld, body: PlanRequest): DayService {
  const day = servicesOfDay(body.date, loaded.world.services, loaded.world.exceptions).find(
    (candidate) => candidate.service.id === body.serviceId && !candidate.closed,
  );
  if (!day) throw ApiError.validation([{ field: 'serviceId', code: 'no-service' }]);
  return day;
}

function serviceOf(loaded: LoadedWorld, reservation: Reservation): string | null {
  const classification = serviceAt(reservation.date, reservation.time, loaded.world.services, loaded.world.exceptions);
  return classification ? serviceKey(classification.day) : null;
}

function instantOf(serviceDay: string, minutes: number, timeZone: string): Date {
  const wall = wallClock(serviceDay, minutes);
  return boundaryInstant(wall.date, wall.time, timeZone);
}

/** The same input and optimizer version give the same id (a name-based UUID over the plan's input). */
function planIdOf(scope: TenantContext, body: PlanRequest, snapshot: ServiceSnapshot, items: PlanItem[]): string {
  const input = JSON.stringify({
    version: OPTIMIZER_VERSION,
    location: scope.locationId,
    date: body.date,
    service: body.serviceId,
    weights: snapshot.config.weights,
    cutoffPassed: snapshot.cutoffPassed,
    items: items.map((item) => [item.reservationId, item.version, item.currentSeatId]),
    occupancies: snapshot.world.occupancies
      .map((o) => [o.reservationId, o.seatId, o.startsAt.toISOString(), o.endsAt.toISOString()])
      .sort((a, b) => compare(a.join(), b.join())),
    tables: snapshot.world.tables.map((t) => [t.id, t.seats, t.archived, t.excluded, t.attributes]),
    blocks: snapshot.world.blocks.map((b) => [b.tableId, b.startsAt.toISOString(), b.endsAt.toISOString()]),
  });
  const hash = createHash('sha256').update(input).digest('hex');
  const variant = ((Number.parseInt(hash[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-${variant}${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

function stalePlan(details: ErrorDetail[]): ApiError {
  return new ApiError(
    HttpStatus.CONFLICT,
    'conflict',
    'STALE_PLAN',
    'The situation changed since the plan was made; nothing was moved. Make a new plan.',
    details,
  );
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function locationOf(scope: TenantContext): string {
  if (!scope.locationId) throw new Error('the optimizer needs a location scope');
  return scope.locationId;
}
