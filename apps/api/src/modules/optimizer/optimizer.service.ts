import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { ApplyPlanRequest, PermissionKey, Plan, PlanRequest } from '@guestit/contracts';
import { addDays, boundaryInstant } from '@guestit/backend';
import type { Logger } from '@guestit/observability/node';
import type { Transaction } from 'kysely';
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
import { type DayService, serviceAt, serviceKey, servicesOfDay, stayFor, wallClock } from '../services/service-rules';
import { PermissionChecker } from '../tenancy/access';
import { ScopedRepository } from '../tenancy/scoped-repository';
import { effectiveConfig, type EffectiveOptimizerConfig } from './optimizer-config.service';
import { OPTIMIZER_VERSION, OptimizerTimeout, plan as runPlanner } from './planner';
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
    const deadline = started + this.budget.hardMs;
    const snapshot = await this.inScope(scope, (trx) => this.read(trx, scope, body));
    const { items, fixed } = classify(snapshot);
    let result: ReturnType<typeof runPlanner>;
    try {
      if (performance.now() > deadline) throw new OptimizerTimeout();
      result = runPlanner({
        world: snapshot.world,
        items: items.map((entry) => entry.item),
        service: { from: snapshot.from, to: snapshot.to },
        shortestStayMinutes: shortestStay(snapshot),
        weights: snapshot.config.weights,
        overBudget: () => performance.now() > deadline,
      });
    } catch (error) {
      if (!(error instanceof OptimizerTimeout)) throw error;
      this.logger.warn('optimizer over its hard time budget', {
        operation: 'optimizer.plan',
        outcome: 'timeout',
        locationId: scope.locationId,
        reservations: items.length,
        durationMs: Math.round(performance.now() - started),
      });
      throw new ApiError(
        HttpStatus.SERVICE_UNAVAILABLE,
        'server',
        'OPTIMIZER_UNAVAILABLE',
        'No plan within the time budget; assign tables by hand.',
      );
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
    const seatRef = (seatId: string) => {
      const seat = snapshot.seats.get(seatId)!;
      return { type: seat.kind, id: seat.seatId, label: seat.name };
    };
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
    return {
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
      fixed,
      unseated: result.unseated,
    };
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
        const verdict = validateSeat(world, candidateOf(reservation), move.toSeatId);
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
    const { services, exceptions } = loaded.world;
    const from = instantOf(body.date, day.from, loaded.timeZone);
    const to = instantOf(body.date, day.to, loaded.timeZone);
    const now = this.clock.now();
    const [settings, live, config] = await Promise.all([
      loadCapacitySettings(trx, location),
      loadLiveBookings(
        trx,
        location,
        loaded.timeZone,
        services,
        exceptions,
        {
          from: boundaryInstant(addDays(body.date, -2), '00:00', loaded.timeZone),
          to: boundaryInstant(addDays(body.date, 3), '00:00', loaded.timeZone),
        },
        now,
      ),
      effectiveConfig(trx, scope.organisationId, location),
    ]);
    const key = `${body.date}|${body.serviceId}`;
    const ids = live.bookings.filter((booking) => booking.serviceKey === key).map((booking) => booking.id);
    const reservations = await loadReservations(trx, location, ids);
    const world: World = {
      ...loaded.world,
      occupancies: live.occupancies,
      capacity: { settings: toRuleSettings(settings), bookings: live.bookings },
    };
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
    };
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
  fixed: Plan['fixed'];
} {
  const items: { item: PlanItem }[] = [];
  const fixed: Plan['fixed'] = [];
  for (const reservation of snapshot.reservations) {
    const assignment = reservation.assignment;
    const eligible = reservation.bookingStatus === 'confirmed' && reservation.visitStatus === 'expected';
    const movable =
      eligible &&
      (assignment === null || (assignment.state === 'provisional' && !assignment.locked && !snapshot.cutoffPassed));
    if (movable) {
      items.push({
        item: {
          reservationId: reservation.id,
          version: reservation.version,
          assignmentId: assignment?.id ?? null,
          currentSeatId: reservation.seatId,
          zoneId: reservation.zoneId,
          candidate: candidateOf(reservation),
          wanted: [...new Set([...reservation.preferredAttributes, ...reservation.requiredAttributes])],
        },
      });
    } else if (reservation.seatId && assignment) {
      fixed.push({
        reservationId: reservation.id,
        seatId: reservation.seatId,
        why: assignment.locked ? 'locked' : assignment.state === 'final' ? 'final' : 'cutoff',
      });
    }
  }
  fixed.sort((a, b) => compare(a.reservationId, b.reservationId));
  return { items, fixed };
}

function candidateOf(reservation: Reservation): PlanItem['candidate'] {
  return {
    reservationId: reservation.id,
    date: reservation.date,
    time: reservation.time,
    startsAt: new Date(reservation.startAt),
    durationMinutes: reservation.durationMinutes,
    partySize: reservation.partySize,
    channel: reservation.channel,
    requiredAttributes: reservation.requiredAttributes,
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
function shortestStay(snapshot: ServiceSnapshot): number {
  const { stay, world } = { stay: snapshot.loaded.stay, world: snapshot.world };
  const start = wallClock(snapshot.day.serviceDay, snapshot.day.from);
  const largest = Math.max(2, ...world.tables.map((table) => table.seats));
  let shortest = Number.POSITIVE_INFINITY;
  for (let party = 1; party <= largest; party++) {
    shortest = Math.min(shortest, stayFor(stay, party, start.date, start.time));
  }
  return shortest;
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
