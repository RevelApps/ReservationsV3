import { Inject, Injectable } from '@nestjs/common';
import type { CreateHoldRequest, Hold, TableAttribute } from '@guestit/contracts';
import { addDays, boundaryInstant, type Occurrence, toLocal } from '@guestit/backend';
import type { Transaction } from 'kysely';
import { ApiError, type ErrorDetail } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { AssignmentService } from '../assignments/assignment.service';
import { type AuditActor, AuditWriter } from '../audit/audit-writer';
import { OVERRIDABLE, type OverridableCode } from '../constraints/capacity-rules';
import {
  type Candidate,
  type CandidateReason,
  type Seat,
  seatsOf,
  validateSeat,
  validateZone,
  type World,
} from '../constraints/constraint-engine';
import { type LoadedWorld, loadWorld } from '../constraints/constraints.service';
import { resolveArrival } from '../services/local-arrival';
import { type ChannelKey, serviceAt, servicesOfDay, stayFor, wallClock } from '../services/service-rules';
import { PermissionChecker } from '../tenancy/access';
import { ScopedRepository } from '../tenancy/scoped-repository';
import { loadCapacitySettings, loadLiveBookings, toRuleSettings } from './capacity-records';

/** What to check: a table or combination, or a zone without a table (CAP-008). */
export interface CapacityRequest {
  date: string;
  time: string;
  occurrence?: Occurrence;
  partySize: number;
  channel: ChannelKey;
  durationMinutes?: number;
  requiredAttributes?: TableAttribute[];
  seatId?: string;
  zoneId?: string;
}

export interface Override {
  codes: OverridableCode[];
  reason: string;
}

export interface CreateReservationInput extends CapacityRequest {
  bookingStatus: 'confirmed' | 'request';
  source: 'widget' | 'google' | 'thefork' | 'phone' | 'walkin' | 'manual';
  holdId?: string;
  override?: Override;
}

/** The capacity core of a reservation (register DR-60); block B13 adds the rest. */
export interface ReservationCore {
  id: string;
  locationId: string;
  startAt: string;
  businessDate: string;
  timeZone: string;
  durationMinutes: number;
  partySize: number;
  zoneId: string;
  seatId: string | null;
  bookingStatus: string;
  channel: string;
  source: string;
  version: number;
  overridden: CandidateReason[];
}

interface Checked {
  loaded: LoadedWorld;
  candidate: Candidate;
  businessDate: string;
  serviceId: string | null;
  seat: Seat | null;
  zoneId: string;
  overridden: CandidateReason[];
}

const NIL = '00000000-0000-0000-0000-000000000000';
const MINUTE = 60_000;

/**
 * The capacity service (block B12; CAP-001..009; ADR 0003; decisions B11,
 * B14, T11). Every write that touches capacity runs here, in one transaction:
 * it locks every operational service whose interval touches the booking's
 * time range (plus turn time) in a fixed order, reads the live bookings under
 * that lock, runs the one constraint engine, and only then writes; the
 * exclusion constraint on table occupancy is the last word. Reservations are
 * created internally in this block (register DR-60); the reservation API
 * follows in blocks B13 and B15.
 */
@Injectable()
export class CapacityService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(AssignmentService) private readonly assignments: AssignmentService,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(PermissionChecker) private readonly permissions: PermissionChecker,
  ) {
    super(database);
  }

  /** The full capacity check under the lock, without writing (block B13 and the availability of B15 call it). */
  check(scope: TenantContext, request: CapacityRequest): Promise<{ ok: true; overridden: CandidateReason[] }> {
    return this.inScope(scope, async (trx) => {
      const checked = await this.lockAndCheck(trx, scope, request, {});
      return { ok: true as const, overridden: checked.overridden };
    });
  }

  /** Creates a reservation through the capacity check (internal in block B12; register DR-60). */
  async createReservation(
    scope: TenantContext,
    input: CreateReservationInput,
    actor: AuditActor,
  ): Promise<ReservationCore> {
    const location = locationOf(scope);
    if (input.override) await this.authoriseOverride(scope, input.override, actor);
    return this.inScope(scope, async (trx) => {
      const checked = await this.lockAndCheck(trx, scope, input, {
        holdId: input.holdId,
        overrides: input.override?.codes,
      });
      if (input.holdId) await this.claimHold(trx, scope, input.holdId);
      const row = await trx
        .insertInto('reservation')
        .values({
          organisation_id: scope.organisationId,
          location_id: location,
          start_at: checked.candidate.startsAt,
          business_date: checked.businessDate as never,
          time_zone: checked.loaded.timeZone,
          duration_min: checked.candidate.durationMinutes,
          party_size: checked.candidate.partySize,
          zone_id: checked.zoneId,
          booking_status: input.bookingStatus,
          channel: input.channel,
          source: input.source,
        })
        .returning(['id', 'version'])
        .executeTakeFirstOrThrow();
      if (checked.seat) {
        await this.occupy(() =>
          this.assignments.assign(
            trx,
            { ...scope, locationId: location },
            {
              reservationId: row.id,
              seat: { kind: checked.seat!.kind, id: checked.seat!.seatId, tableIds: checked.seat!.tableIds },
              startsAt: checked.candidate.startsAt,
              endsAt: new Date(checked.candidate.startsAt.getTime() + checked.candidate.durationMinutes * MINUTE),
              turnMinutes: checked.loaded.world.turnMinutes,
              origin: 'staff',
              createdBy: actor.actorId,
            },
          ),
        );
      }
      if (input.holdId) {
        await trx
          .updateTable('capacity_hold')
          .set({ consumed_by_reservation_id: row.id, consumed_at: this.clock.now() })
          .where('location_id', '=', location)
          .where('id', '=', input.holdId)
          .execute();
      }
      const core: ReservationCore = {
        id: row.id,
        locationId: location,
        startAt: checked.candidate.startsAt.toISOString(),
        businessDate: checked.businessDate,
        timeZone: checked.loaded.timeZone,
        durationMinutes: checked.candidate.durationMinutes,
        partySize: checked.candidate.partySize,
        zoneId: checked.zoneId,
        seatId: checked.seat?.seatId ?? null,
        bookingStatus: input.bookingStatus,
        channel: input.channel,
        source: input.source,
        version: row.version,
        overridden: checked.overridden,
      };
      const { overridden: _o, locationId: _l, ...after } = core;
      await this.record(trx, scope, actor, 'reservation.create', 'reservation', row.id, undefined, after);
      if (checked.overridden.length > 0) {
        await this.record(trx, scope, actor, 'capacity.override', 'reservation', row.id, undefined, {
          codes: checked.overridden,
          reason: input.override!.reason,
        });
      }
      return core;
    });
  }

  /** Cancels a reservation: service, zone and table capacity are free in the same transaction (acceptance 5). */
  cancelReservation(scope: TenantContext, id: string, actor: AuditActor): Promise<void> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const current = await trx
        .selectFrom('reservation')
        .select(['id', 'start_at', 'duration_min', 'booking_status'])
        .where('location_id', '=', location)
        .where('id', '=', id)
        .executeTakeFirst();
      if (!current) throw ApiError.notFound();
      if (current.booking_status === 'cancelled') return;
      const start = new Date(current.start_at);
      const local = toLocal(start, await this.zoneOf(trx, scope));
      const loaded = await loadWorld(trx, scope, local.date, []);
      await this.lock(trx, scope, lockKeys(loaded, local.date, local.time, start, current.duration_min));
      const locked = await trx
        .selectFrom('reservation')
        .select(['booking_status', 'version'])
        .where('location_id', '=', location)
        .where('id', '=', id)
        .forUpdate()
        .executeTakeFirstOrThrow();
      if (locked.booking_status === 'cancelled') return;
      const now = this.clock.now();
      await trx
        .updateTable('reservation')
        .set((eb) => ({ booking_status: 'cancelled', cancelled_at: now, version: eb('version', '+', 1) }))
        .where('location_id', '=', location)
        .where('id', '=', id)
        .execute();
      await this.assignments.release(trx, { ...scope, locationId: location }, id, now);
      await this.record(
        trx,
        scope,
        actor,
        'reservation.cancel',
        'reservation',
        id,
        { bookingStatus: locked.booking_status },
        { bookingStatus: 'cancelled' },
      );
    });
  }

  /** Holds capacity while a booking is completed (T11; DR-04). */
  createHold(scope: TenantContext, body: CreateHoldRequest, actor: AuditActor): Promise<Hold> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const request: CapacityRequest = { ...body, channel: body.channel ?? 'counter' };
      const checked = await this.lockAndCheck(trx, scope, request, {});
      const settings = await loadCapacitySettings(trx, location);
      const now = this.clock.now();
      const expiresAt = new Date(now.getTime() + settings.holdMinutes * MINUTE);
      const row = await trx
        .insertInto('capacity_hold')
        .values({
          organisation_id: scope.organisationId,
          location_id: location,
          business_date: checked.businessDate as never,
          service_id: checked.serviceId,
          start_at: checked.candidate.startsAt,
          duration_min: checked.candidate.durationMinutes,
          party_size: checked.candidate.partySize,
          zone_id: checked.zoneId,
          table_id: checked.seat?.kind === 'table' ? checked.seat.seatId : null,
          combination_id: checked.seat?.kind === 'combination' ? checked.seat.seatId : null,
          channel: request.channel,
          created_by: actor.actorId,
          expires_at: expiresAt,
          created_at: now,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      const hold: Hold = {
        id: row.id,
        locationId: location,
        businessDate: checked.businessDate,
        startAt: checked.candidate.startsAt.toISOString(),
        durationMinutes: checked.candidate.durationMinutes,
        partySize: checked.candidate.partySize,
        zoneId: checked.zoneId,
        seatId: checked.seat?.seatId ?? null,
        channel: request.channel,
        expiresAt: expiresAt.toISOString(),
      };
      const { locationId: _l, ...after } = hold;
      await this.record(trx, scope, actor, 'capacity.hold_created', 'capacity_hold', row.id, undefined, after);
      return hold;
    });
  }

  /** Releases a hold; releasing an expired or released one succeeds too. */
  releaseHold(scope: TenantContext, id: string, actor: AuditActor): Promise<void> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const hold = await trx
        .selectFrom('capacity_hold')
        .select(['consumed_at', 'released_at', 'expires_at'])
        .where('location_id', '=', location)
        .where('id', '=', id)
        .forUpdate()
        .executeTakeFirst();
      if (!hold) throw ApiError.notFound();
      if (hold.consumed_at !== null)
        throw ApiError.conflict('HOLD_CONSUMED', 'This hold already became a reservation.');
      if (hold.released_at !== null) return;
      const now = this.clock.now();
      const expiresAt = new Date(hold.expires_at);
      const releasedAt = expiresAt.getTime() <= now.getTime() ? expiresAt : now;
      await trx
        .updateTable('capacity_hold')
        .set({ released_at: releasedAt })
        .where('location_id', '=', location)
        .where('id', '=', id)
        .execute();
      await this.record(trx, scope, actor, 'capacity.hold_released', 'capacity_hold', id, undefined, {
        releasedAt: releasedAt.toISOString(),
      });
    });
  }

  // ---- the check under the lock ----

  private async lockAndCheck(
    trx: Transaction<DB>,
    scope: TenantContext,
    request: CapacityRequest,
    extra: { holdId?: string; overrides?: OverridableCode[] },
  ): Promise<Checked> {
    if ((request.seatId === undefined) === (request.zoneId === undefined)) {
      throw ApiError.validation([{ field: 'seatId', code: 'seat_or_zone' }]);
    }
    const location = locationOf(scope);
    const loaded = await loadWorld(trx, scope, request.date, []);
    const { services, exceptions } = loaded.world;
    // ADR 0016: a non-existent or ambiguous wall-clock time is refused before anything else.
    const arrival = resolveArrival(request, loaded.timeZone, services, exceptions);
    const candidate: Candidate = {
      date: request.date,
      time: request.time,
      startsAt: arrival.at,
      durationMinutes: request.durationMinutes ?? stayFor(loaded.stay, request.partySize, request.date, request.time),
      partySize: request.partySize,
      channel: request.channel,
      requiredAttributes: request.requiredAttributes ?? [],
      holdId: extra.holdId,
      overrides: extra.overrides,
    };
    await this.lock(trx, scope, lockKeys(loaded, request.date, request.time, arrival.at, candidate.durationMinutes));
    const [settings, live] = await Promise.all([
      loadCapacitySettings(trx, location),
      loadLiveBookings(
        trx,
        location,
        loaded.timeZone,
        services,
        exceptions,
        {
          from: boundaryInstant(addDays(request.date, -2), '00:00', loaded.timeZone),
          to: boundaryInstant(addDays(request.date, 3), '00:00', loaded.timeZone),
        },
        this.clock.now(),
      ),
    ]);
    const world: World = {
      ...loaded.world,
      occupancies: live.occupancies,
      capacity: { settings: toRuleSettings(settings), bookings: live.bookings },
    };
    const classification = serviceAt(request.date, request.time, services, exceptions);
    const base = {
      loaded: { ...loaded, world },
      candidate,
      businessDate: arrival.businessDate,
      serviceId: classification?.day.service.id ?? null,
    };
    if (request.seatId !== undefined) {
      const seat = seatsOf(world).find((candidateSeat) => candidateSeat.seatId === request.seatId) ?? null;
      const verdict = validateSeat(world, candidate, request.seatId);
      if (!verdict.ok) refuse(verdict.candidateReasons, verdict.reasons, 'seatId');
      return { ...base, seat, zoneId: seat!.zoneId, overridden: verdict.overridden };
    }
    const verdict = validateZone(world, candidate, request.zoneId!);
    if (!verdict.ok) refuse(verdict.candidateReasons, verdict.reasons, 'zoneId');
    return { ...base, seat: null, zoneId: request.zoneId!, overridden: verdict.overridden };
  }

  /** Locks the capacity domain one key at a time in the fixed order (ADR 0003), so two writers never deadlock. */
  private async lock(trx: Transaction<DB>, scope: TenantContext, keys: LockKey[]): Promise<void> {
    const location = locationOf(scope);
    for (const key of keys) {
      await trx
        .insertInto('capacity_lock')
        .values({
          location_id: location,
          service_day: key.serviceDay as never,
          service_ref: key.serviceRef,
          organisation_id: scope.organisationId,
        })
        .onConflict((conflict) => conflict.doNothing())
        .execute();
      await trx
        .selectFrom('capacity_lock')
        .select('service_ref')
        .where('location_id', '=', location)
        .where('service_day', '=', key.serviceDay as never)
        .where('service_ref', '=', key.serviceRef)
        .forUpdate()
        .execute();
    }
  }

  private async claimHold(trx: Transaction<DB>, scope: TenantContext, holdId: string): Promise<void> {
    const hold = await trx
      .selectFrom('capacity_hold')
      .select(['consumed_at', 'released_at', 'expires_at'])
      .where('location_id', '=', locationOf(scope))
      .where('id', '=', holdId)
      .forUpdate()
      .executeTakeFirst();
    if (!hold) throw ApiError.validation([{ field: 'holdId', code: 'unknown_hold' }]);
    if (hold.consumed_at !== null) throw ApiError.conflict('HOLD_CONSUMED', 'This hold already became a reservation.');
    if (hold.released_at !== null || new Date(hold.expires_at).getTime() <= this.clock.now().getTime()) {
      throw ApiError.conflict(
        'HOLD_EXPIRED',
        'The hold has expired; the time is no longer held. Look again for availability.',
      );
    }
  }

  private async authoriseOverride(scope: TenantContext, override: Override, actor: AuditActor): Promise<void> {
    const details: ErrorDetail[] = [];
    if (override.codes.length === 0) details.push({ field: 'override.codes', code: 'empty' });
    override.codes.forEach((code, index) => {
      if (!(OVERRIDABLE as readonly string[]).includes(code))
        details.push({ field: `override.codes.${index}`, code: 'not_overridable' });
    });
    const reason = override.reason.trim();
    if (reason.length === 0 || reason.length > 500) details.push({ field: 'override.reason', code: 'required' });
    if (details.length > 0) throw ApiError.validation(details);
    if (actor.actorType !== 'staff' || !actor.actorId) throw ApiError.forbidden();
    const decision = await this.permissions.decide(actor.actorId, 'reservation.overbook', {
      organisationId: scope.organisationId,
      locationId: locationOf(scope),
    });
    if (decision !== 'granted') throw ApiError.forbidden();
  }

  private async occupy<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      // The exclusion constraint saw a concurrent occupancy the lock did not cover.
      if ((error as { code?: string }).code === '23P01')
        throw ApiError.capacityChanged([{ field: 'seatId', code: 'overlap' }]);
      throw error;
    }
  }

  private async zoneOf(trx: Transaction<DB>, scope: TenantContext): Promise<string> {
    const row = await trx
      .selectFrom('location')
      .select('timezone')
      .where('organisation_id', '=', scope.organisationId)
      .where('id', '=', locationOf(scope))
      .executeTakeFirst();
    if (!row) throw ApiError.notFound();
    return row.timezone;
  }

  private record(
    trx: Transaction<DB>,
    scope: TenantContext,
    actor: AuditActor,
    action: string,
    entityType: string,
    entityId: string,
    before: Record<string, unknown> | undefined,
    after: Record<string, unknown>,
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
        before,
        after,
      },
      this.clock.now(),
    );
  }
}

function locationOf(scope: TenantContext): string {
  if (!scope.locationId) throw new Error('capacity needs a location scope');
  return scope.locationId;
}

// ---- the lock domain (ADR 0003) ----

export interface LockKey {
  serviceDay: string;
  serviceRef: string;
}

/**
 * Every operational service whose arrival interval touches [start, end + turn
 * time], sorted by (service day, service id). Two overlapping bookings whose
 * arrivals lie in services always share a lock: the service of the later
 * arrival touches the earlier booking's range. An arrival outside every
 * service (an override) locks every service of the surrounding days and the
 * nil key, so it meets every other writer.
 */
export function lockKeys(
  loaded: LoadedWorld,
  date: string,
  time: string,
  start: Date,
  durationMinutes: number,
): LockKey[] {
  const { services, exceptions, turnMinutes } = loaded.world;
  const end = new Date(start.getTime() + (durationMinutes + turnMinutes) * MINUTE);
  const inside = serviceAt(date, time, services, exceptions) !== null;
  const keys = new Map<string, LockKey>();
  for (const day of [addDays(date, -1), date, addDays(date, 1)]) {
    for (const dayService of servicesOfDay(day, services, exceptions, { includeArchived: true })) {
      const from = instantOf(day, dayService.from, loaded.timeZone);
      const to = instantOf(day, dayService.to, loaded.timeZone);
      const touches = from.getTime() <= end.getTime() && start.getTime() <= to.getTime();
      if (touches || !inside) {
        keys.set(`${day}|${dayService.service.id}`, { serviceDay: day, serviceRef: dayService.service.id });
      }
    }
  }
  if (!inside) keys.set(`${date}|${NIL}`, { serviceDay: date, serviceRef: NIL });
  return [...keys.values()].sort((a, b) => compare(a.serviceDay, b.serviceDay) || compare(a.serviceRef, b.serviceRef));
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function instantOf(serviceDay: string, minutes: number, timeZone: string): Date {
  const wall = wallClock(serviceDay, minutes);
  return boundaryInstant(wall.date, wall.time, timeZone);
}

// ---- refusals ----

/** Rules that depend on other bookings: the capacity changed between looking and writing (409). */
const CHANGED = new Set(['service-cap', 'arrival-cap', 'zone-cap', 'occupied']);

const API_CODE: Record<string, string> = {
  occupied: 'overlap',
  archived: 'no-table',
  'unknown-seat': 'no-table',
  'zone-archived': 'no-zone',
  'unknown-zone': 'no-zone',
};

function refuse(candidateReasons: readonly string[], reasons: readonly string[], field: 'seatId' | 'zoneId'): never {
  const details: ErrorDetail[] = [
    ...candidateReasons.map((code) => ({ field: 'time', code })),
    ...reasons.map((code) => ({
      field,
      code: code === 'not-online' ? (field === 'seatId' ? 'table-offline' : 'zone-offline') : (API_CODE[code] ?? code),
    })),
  ];
  const all = [...candidateReasons, ...reasons];
  if (all.every((code) => CHANGED.has(code))) throw ApiError.capacityChanged(details);
  throw ApiError.validation(details);
}
