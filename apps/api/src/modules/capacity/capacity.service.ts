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
import { type AuditActor, AuditWriter } from '../audit/audit-writer';
import { OVERRIDABLE, type OverridableCode } from '../constraints/capacity-rules';
import {
  type Candidate,
  type FeasibleSeat,
  type FeasibleSet,
  feasibleSet,
  isRequestZone,
  requestZoneOpen,
  type Seat,
  seatsOf,
  typeAllowsZone,
  typeReasons,
  validateSeat,
  validateZone,
  type ZoneOptions,
  type World,
} from '../constraints/constraint-engine';
import { type LoadedWorld, loadEngineZones, loadWorld } from '../constraints/constraints.service';
import { type BookingWindow, bookingWindowReasons } from '../services/booking-window';
import { resolveArrival } from '../services/local-arrival';
import { type ChannelKey, serviceAt, servicesOfDay, stayFor, wallClock } from '../services/service-rules';
import { PermissionChecker } from '../tenancy/access';
import { ScopedRepository } from '../tenancy/scoped-repository';
import { loadReservationSettings } from '../reservations/reservation-records';
import { typeDurationOf, typeRuleOf } from '../reservation-types/reservation-type-records';
import { loadCapacitySettings, loadLiveBookings, toRuleSettings } from './capacity-records';

/** The foreign keys that say a table or combination no longer exists. */
const SEAT_KEYS = new Set([
  'table_assignment_table_fkey',
  'table_assignment_combination_fkey',
  'table_occupancy_table_fkey',
  'capacity_hold_table_fkey',
  'capacity_hold_combination_fkey',
]);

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
  /** FEAT-020: the reservation's type; its days, arrival window and zones apply (register DR-139). */
  reservationTypeId?: string | null;
  /**
   * FEAT-020: which of the type's rules this check applies; both by default.
   * A change applies the day and time rules only when it moves the arrival or
   * changes the type, and the zone rule only when it moves the seat or zone or
   * changes the type, so a rule added later never blocks an unrelated edit
   * (PRODUCT-DECISIONS § 6).
   */
  typeRules?: { days: boolean; zones: boolean };
  /**
   * DR-191 (A): false skips the zones of the arrival's service. A change applies
   * them only when it moves the seat, the zone or the arrival, like the type's
   * zone rule. Applied by default.
   */
  serviceZones?: boolean;
  /** DR-207: the seat the reservation already has and its party there; its size never refuses what stays. */
  keepSeat?: { seatId: string; partySize: number };
  /** DR-210: the zone the reservation already waits in without a table, and its party there. */
  keepZone?: { zoneId: string; partySize: number };
  /**
   * DR-210: false skips the opening hours, the arrival pacing and the service
   * limit: staff give a saved booking another table and its arrival, party,
   * stay and type stay. Applied by default.
   */
  timeLimits?: boolean;
}

export interface Override {
  codes: OverridableCode[];
  reason: string;
}

export interface CheckExtras {
  holdId?: string;
  overrides?: OverridableCode[];
  /** An existing reservation being re-validated (block B13). */
  reservationId?: string;
  /** An online large-party request without a table (RES-014). */
  groupRequest?: boolean;
  /** A new online booking or hold: the lead time and horizon apply (block B14; register DR-65). */
  bookingWindow?: BookingWindow;
  /**
   * The server chooses the seat under the lock (public booking, block B15;
   * register DR-67): the request names neither a seat nor a zone.
   */
  autoSeat?: boolean;
  /** FEAT-023 (DR-160 d), with `autoSeat`: no proposable table keeps the booking without one. */
  autoSeatOrZone?: boolean;
  /**
   * DR-191 (B), with `autoSeat` online: when no table outside the request zones
   * can be proposed, the booking arrives as a request in a request zone.
   */
  requestZones?: boolean;
  /**
   * DR-191 (B): the booking is not a guest's own (staff, who approve requests
   * themselves): request zones do not apply, whatever the channel, so the
   * server may choose a table there.
   */
  notGuest?: boolean;
  /**
   * ZC item 6, with a named zone: the zone is kept only when the party fits
   * there; otherwise the first zone with room is taken, by `chooseZone`'s rule,
   * with the type's zone rule applied to it. No zone with room: `chooseZone`'s
   * refusal (`422 zoneId no-zone`, or `409` when other bookings fill them).
   */
  otherZoneIfFull?: boolean;
}

/** The outcome of a successful check under the lock. */
export interface Checked {
  loaded: LoadedWorld;
  candidate: Candidate;
  businessDate: string;
  serviceId: string | null;
  seat: Seat | null;
  zoneId: string;
  overridden: OverridableCode[];
  /** DR-191 (B): an online booking placed as a request in a request zone (no table). */
  requestZone?: boolean;
}

const NIL = '00000000-0000-0000-0000-000000000000';
const MINUTE = 60_000;

/**
 * The capacity service (block B12; CAP-001..009; ADR 0003; decisions B11,
 * B14, T11). Every write that touches capacity runs here, in one transaction:
 * it locks every operational service whose interval touches the booking's
 * time range (plus turn time) in a fixed order, reads the live bookings under
 * that lock, runs the one constraint engine, and only then writes; the
 * exclusion constraint on table occupancy is the last word. Block B13's
 * reservation domain (`../reservations/reservations.service.ts`) writes
 * reservations through these steps; the reservation API follows in block B15.
 */
@Injectable()
export class CapacityService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(PermissionChecker) private readonly permissions: PermissionChecker,
  ) {
    super(database);
  }

  /** The full capacity check under the lock, without writing (block B13 and the availability of B15 call it). */
  check(scope: TenantContext, request: CapacityRequest): Promise<{ ok: true; overridden: OverridableCode[] }> {
    return this.inScope(scope, async (trx) => {
      const checked = await this.lockAndCheck(trx, scope, request, {});
      return { ok: true as const, overridden: checked.overridden };
    });
  }

  /** Holds capacity while a booking is completed (T11; DR-04). */
  createHold(
    scope: TenantContext,
    body: (CreateHoldRequest | Omit<CreateHoldRequest, 'seatId' | 'zoneId'>) & { reservationTypeId?: string },
    actor: AuditActor,
    options: { autoSeat?: boolean } = {},
  ): Promise<Hold> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const request: CapacityRequest = { ...body, channel: body.channel ?? 'counter' };
      const bookingWindow = request.channel === 'online' ? await loadReservationSettings(trx, location) : undefined;
      const checked = await this.lockAndCheck(trx, scope, request, { bookingWindow, autoSeat: options.autoSeat });
      const settings = await loadCapacitySettings(trx, location);
      const now = this.clock.now();
      const expiresAt = new Date(now.getTime() + settings.holdMinutes * MINUTE);
      const row = await this.occupy(() =>
        trx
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
          .executeTakeFirstOrThrow(),
      );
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

  /**
   * Locks the capacity domain of the request and runs the full check against
   * the live bookings read under that lock. The caller writes in the same
   * transaction (block B13 reservations, holds). `reservationId` re-validates
   * an existing reservation: its own seat and guests are not counted against it.
   */
  async lockAndCheck(
    trx: Transaction<DB>,
    scope: TenantContext,
    request: CapacityRequest,
    extra: CheckExtras = {},
  ): Promise<Checked> {
    const named = (request.seatId === undefined ? 0 : 1) + (request.zoneId === undefined ? 0 : 1);
    if (extra.autoSeat ? named !== 0 : named !== 1) {
      throw ApiError.validation([{ field: 'seatId', code: 'seat_or_zone' }]);
    }
    // DR-210: `too-small` is about a table staff name; the server never chooses one that is too small.
    const overrides = extra.autoSeat ? extra.overrides?.filter((code) => code !== 'too-small') : extra.overrides;
    const { world, candidate, base, typeZoneIds } = await this.evaluate(
      trx,
      scope,
      request,
      { ...extra, overrides },
      true,
    );
    if (extra.autoSeat) {
      if (extra.groupRequest) {
        const zoneId = chooseZone(world, candidate);
        return { ...base, seat: null, zoneId, overridden: [] };
      }
      if (extra.requestZones && candidate.channel === 'online') {
        const set = feasibleSet(world, candidate);
        const instant = rankSeats(onlineSeats(world, candidate, set.feasible), candidate.partySize).some(
          (seat) => seat.proposable,
        );
        const zoneId = instant ? null : requestZoneFor(world, candidate);
        if (zoneId) return { ...base, seat: null, zoneId, overridden: [], requestZone: true };
      }
      if (extra.autoSeatOrZone) {
        // FEAT-023 (DR-160 d): nothing may be proposed — kept without a table, still checked per zone.
        const set = feasibleSet(world, candidate);
        const proposable = rankSeats(set.feasible, candidate.partySize).some((seat) => seat.proposable);
        if (set.candidateReasons.length === 0 && !proposable) {
          const zoneId = chooseZone(world, candidate);
          // DR-210: what an override waived is recorded too when the server chooses the place.
          const { overridden } = overrides?.length ? validateZone(world, candidate, zoneId) : { overridden: [] };
          return { ...base, seat: null, zoneId, overridden };
        }
      }
      const seat = chooseSeat(world, candidate, { requestZones: !extra.notGuest });
      const { overridden } = overrides?.length ? validateSeat(world, candidate, seat.seatId) : { overridden: [] };
      return { ...base, seat, zoneId: seat.zoneId, overridden };
    }
    if (request.seatId !== undefined) {
      const seat = seatsOf(world).find((candidateSeat) => candidateSeat.seatId === request.seatId) ?? null;
      const verdict = validateSeat(world, candidate, request.seatId);
      if (!verdict.ok) refuse(verdict.candidateReasons, verdict.reasons, 'seatId');
      return { ...base, seat, zoneId: seat!.zoneId, overridden: verdict.overridden };
    }
    // ZC item 6 (Codex): a time proposal and its acceptance judge the request's own zone by the stored table
    // requirement too (block B19), as the zone picked instead; every other zone check is unchanged.
    const verdict = validateZone(
      world,
      candidate,
      request.zoneId!,
      extra.otherZoneIfFull ? { requiredAttributes: true } : {},
    );
    if (!verdict.ok && extra.otherZoneIfFull && verdict.candidateReasons.length === 0) {
      // ZC item 6: the party does not fit the named zone; another zone of this location's world takes it,
      // under the same lock. A zone other than the named one meets the type's zone rule, and its table for
      // the party meets the stored table requirement (block B19; Codex: never an inaccessible zone).
      const moved: Candidate = candidate.typeRule
        ? { ...candidate, typeRule: { ...candidate.typeRule, zoneIds: typeZoneIds } }
        : candidate;
      const zoneId = chooseZone(world, moved, { requiredAttributes: true });
      return { ...base, candidate: moved, seat: null, zoneId, overridden: [] };
    }
    if (!verdict.ok) refuse(verdict.candidateReasons, verdict.reasons, 'zoneId');
    return { ...base, seat: null, zoneId: request.zoneId!, overridden: verdict.overridden };
  }

  /**
   * Every valid seat for one booking, read without the capacity lock (block
   * B18): the staff picker, the work list's suggestion and the walk-in
   * options show it. It runs the same engine on the same world as
   * `lockAndCheck`, which every write still goes through, so a seat shown
   * here is one the write accepts unless the floor changed in between.
   */
  feasible(
    scope: TenantContext,
    request: Omit<CapacityRequest, 'seatId' | 'zoneId'>,
    extra: Pick<CheckExtras, 'reservationId' | 'overrides'> = {},
  ): Promise<{ set: FeasibleSet; candidate: Candidate; ranked: RankedSeat[] }> {
    return this.inScope(scope, async (trx) => {
      const { world, candidate } = await this.evaluate(trx, scope, request, extra, false);
      const set = feasibleSet(world, candidate);
      return { set, candidate, ranked: rankSeats(set.feasible, candidate.partySize) };
    });
  }

  /** The world and the candidate of one booking: under the lock for a write, without it for a read. */
  private async evaluate(
    trx: Transaction<DB>,
    scope: TenantContext,
    request: CapacityRequest,
    extra: CheckExtras,
    lock: boolean,
  ): Promise<{
    world: World;
    candidate: Candidate;
    base: Omit<Checked, 'seat' | 'zoneId' | 'overridden'>;
    /** The type's zone rule, also when this check leaves it out (ZC item 6: a zone picked instead meets it). */
    typeZoneIds: string[];
  }> {
    const location = locationOf(scope);
    const loaded = await loadWorld(trx, scope, request.date, []);
    const { services, exceptions } = loaded.world;
    // ADR 0016: a non-existent or ambiguous wall-clock time is refused before anything else.
    const arrival = resolveArrival(request, loaded.timeZone, services, exceptions);
    if (extra.bookingWindow) {
      const reasons = bookingWindowReasons(
        extra.bookingWindow,
        this.clock.now(),
        { date: request.date, startsAt: arrival.at },
        loaded.timeZone,
      );
      if (reasons.length > 0) {
        throw ApiError.validation(reasons.map((code) => ({ field: code === 'lead' ? 'time' : 'date', code })));
      }
    }
    const typeRule = await typeRuleOf(trx, location, request.reservationTypeId);
    const applies = request.typeRules ?? { days: true, zones: true };
    // ZC item 8: a length the request names wins, then the type's fixed stay, then the usual rule.
    const typeMinutes =
      request.durationMinutes === undefined ? await typeDurationOf(trx, location, request.reservationTypeId) : null;
    const candidate: Candidate = {
      date: request.date,
      time: request.time,
      startsAt: arrival.at,
      durationMinutes:
        request.durationMinutes ?? typeMinutes ?? stayFor(loaded.stay, request.partySize, request.date, request.time),
      partySize: request.partySize,
      channel: request.channel,
      requiredAttributes: request.requiredAttributes ?? [],
      holdId: extra.holdId,
      overrides: extra.overrides,
      reservationId: extra.reservationId,
      groupRequest: extra.groupRequest,
      ...(request.serviceZones === false ? { serviceZones: false } : {}),
      ...(request.keepSeat ? { keepSeat: request.keepSeat } : {}),
      ...(request.keepZone ? { keepZone: request.keepZone } : {}),
      ...(request.timeLimits === false ? { timeLimits: false } : {}),
      ...(typeRule
        ? {
            typeRule: {
              zoneIds: applies.zones ? typeRule.zoneIds : [],
              days: applies.days ? typeRule.days : [],
              // DR-191 (K): the period, like the days: checked when the arrival or the type changes, never on what stays.
              ...(applies.days
                ? { validFrom: typeRule.validFrom ?? null, validUntil: typeRule.validUntil ?? null }
                : {}),
            },
          }
        : {}),
    };
    let zones = loaded.world.zones;
    if (lock) {
      await this.lock(trx, scope, lockKeys(loaded, request.date, request.time, arrival.at, candidate.durationMinutes));
      // DR-191 (B), review rounds 3 and 4: the zones as they are once the lock is held — online or not, archived or
      // not, instant or request — so a zone staff changed while this write waited never confirms a guest on what it
      // was before (also a booking with or without a hold).
      zones = await loadEngineZones(trx, location);
    }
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
      zones,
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
    return { world, candidate, base, typeZoneIds: typeRule?.zoneIds ?? [] };
  }

  /** Locks the capacity domain one key at a time in the fixed order (ADR 0003), so two writers never deadlock. */
  async lock(trx: Transaction<DB>, scope: TenantContext, keys: LockKey[]): Promise<void> {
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

  /** A hold being consumed must be live (DR-04): consumed → HOLD_CONSUMED, released or expired → HOLD_EXPIRED. */
  async claimHold(trx: Transaction<DB>, scope: TenantContext, holdId: string): Promise<void> {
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

  /** Marks a claimed hold as consumed by the new reservation, in the same transaction. */
  async consumeHold(trx: Transaction<DB>, scope: TenantContext, holdId: string, reservationId: string): Promise<void> {
    await trx
      .updateTable('capacity_hold')
      .set({ consumed_by_reservation_id: reservationId, consumed_at: this.clock.now() })
      .where('location_id', '=', locationOf(scope))
      .where('id', '=', holdId)
      .execute();
  }

  /** Locks the capacity domain of an existing stay (changes that free or restore capacity). */
  async lockStay(
    trx: Transaction<DB>,
    scope: TenantContext,
    start: Date,
    durationMinutes: number,
  ): Promise<LoadedWorld> {
    const local = toLocal(start, await this.zoneOf(trx, scope));
    const loaded = await loadWorld(trx, scope, local.date, []);
    await this.lock(trx, scope, lockKeys(loaded, local.date, local.time, start, durationMinutes));
    return loaded;
  }

  /**
   * FEAT-020: the type's rules for a reservation whose arrival and seat stay
   * as they are (only its type changes). The same rule functions the engine
   * runs; returns the rules an override waived. Refused: 422 with `time`
   * `type-day` / `type-time` or `zoneId` `type-zone`.
   */
  async checkTypeRules(
    trx: Transaction<DB>,
    locationId: string,
    typeId: string,
    at: { date: string; time: string; zoneId: string },
    overrides: OverridableCode[] = [],
  ): Promise<OverridableCode[]> {
    const rule = await typeRuleOf(trx, locationId, typeId);
    if (!rule) return [];
    const found: OverridableCode[] = [...typeReasons(rule, at.date, at.time)];
    if (!typeAllowsZone(rule, at.zoneId)) found.push('type-zone');
    const refused = found.filter((code) => !overrides.includes(code));
    if (refused.length > 0) {
      throw ApiError.validation(refused.map((code) => ({ field: code === 'type-zone' ? 'zoneId' : 'time', code })));
    }
    return found;
  }

  /**
   * An override needs overridable codes, a reason and `reservation.overbook`
   * (CAP-007). `too-small` alone needs `table.assign` (DR-210): seating a party
   * at a table that is too small is a choice of table, not of a rule.
   */
  async authoriseOverride(scope: TenantContext, override: Override, actor: AuditActor): Promise<void> {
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
    const onlyTable = override.codes.every((code) => code === 'too-small');
    const decision = await this.permissions.decide(actor.actorId, onlyTable ? 'table.assign' : 'reservation.overbook', {
      organisationId: scope.organisationId,
      locationId: locationOf(scope),
    });
    if (decision !== 'granted') throw ApiError.forbidden();
  }

  /**
   * Runs a seat write; the exclusion constraint's 23P01 becomes 409
   * CAPACITY_CHANGED. A table or combination deleted in Settings since it was
   * read is refused like any table that is not there (422), never a 500.
   */
  async occupy<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      const { code, constraint } = error as { code?: string; constraint?: string };
      // The exclusion constraint saw a concurrent occupancy the lock did not cover.
      if (code === '23P01') throw ApiError.capacityChanged([{ field: 'seatId', code: 'overlap' }]);
      if (code === '23503' && constraint !== undefined && SEAT_KEYS.has(constraint)) {
        throw ApiError.validation([{ field: 'seatId', code: 'no-table' }]);
      }
      throw error;
    }
  }

  /** The location's IANA zone. */
  async zoneOf(trx: Transaction<DB>, scope: TenantContext): Promise<string> {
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

/**
 * The seat the server chooses for a guest (block B15; register DR-67), as the
 * prototype's suggestSeats: among the feasible seats, never one marked "not
 * proposed automatically", the smallest that fits, a single table before a
 * combination, a seat without a minimum-party warning first, then the stable
 * seat order. Nothing feasible: the reasons decide between 409 (taken by
 * other bookings) and 422 (nothing fits this party).
 */
export function chooseSeat(world: World, candidate: Candidate, options: { requestZones?: boolean } = {}): Seat {
  // DR-191 (B): request zones apply to a guest's own online booking; staff (`requestZones: false`) may get a table there.
  const allowed = <T extends { zoneId: string }>(seats: readonly T[]): T[] =>
    options.requestZones === false ? [...seats] : onlineSeats(world, candidate, seats);
  const set = feasibleSet(world, candidate);
  if (set.candidateReasons.length > 0) refuse(set.candidateReasons, [], 'seatId');
  const best = rankSeats(allowed(set.feasible), candidate.partySize).find((seat) => seat.proposable);
  if (best) {
    const { warnings: _warnings, proposable: _proposable, ...seat } = best;
    return seat;
  }
  // DR-191 (B): the request zones' tables are left out of the reasons too, or a guest would learn from
  // 409 (taken) against 422 (nothing fits) whether a table there is booked.
  const taken = allowed(set.discarded).filter(
    (seat) => seat.reasons.length > 0 && seat.reasons.every((r) => CHANGED.has(r)),
  );
  if (taken.length > 0) refuse([], [...new Set(taken.flatMap((seat) => seat.reasons))], 'seatId');
  throw ApiError.validation([{ field: 'seatId', code: 'no-table' }]);
}

/** DR-191 (B): online, a table in a request zone is never booked at once, held or chosen by the server. */
export function onlineSeats<T extends { zoneId: string }>(
  world: World,
  candidate: Candidate,
  seats: readonly T[],
): T[] {
  return candidate.channel === 'online' ? seats.filter((seat) => !isRequestZone(world, seat.zoneId)) : [...seats];
}

/** DR-191 (B): the request zone an online booking arrives in, the first in zone order that is open for it; or null. */
export function requestZoneFor(world: World, candidate: Candidate): string | null {
  const zones = [...world.zones].sort((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : 1));
  return zones.find((zone) => requestZoneOpen(world, candidate, zone.id))?.id ?? null;
}

export type RankedSeat = FeasibleSeat & { /** Not marked "not proposed automatically" (DR-58). */ proposable: boolean };

/**
 * The placement rule as one ordering (block B18 shares it with block B15's
 * `chooseSeat`): seats that may be proposed automatically first, then the
 * fewest spare seats, a single table before a combination, a seat without a
 * minimum-party warning first, then the stable seat order.
 */
export function rankSeats(feasible: readonly FeasibleSeat[], partySize: number): RankedSeat[] {
  return feasible
    .map((seat, order) => ({
      seat: {
        ...seat,
        proposable: !seat.warnings.some((w) => w === 'excluded' || w === 'blocked' || w === 'too-small'),
      },
      order,
    }))
    .sort(
      (a, b) =>
        Number(b.seat.proposable) - Number(a.seat.proposable) ||
        a.seat.seats - partySize - (b.seat.seats - partySize) ||
        (a.seat.kind === b.seat.kind ? 0 : a.seat.kind === 'table' ? -1 : 1) ||
        Number(a.seat.warnings.includes('below-minimum')) - Number(b.seat.warnings.includes('below-minimum')) ||
        a.order - b.order,
    )
    .map((entry) => entry.seat);
}

/** The zone of a large-party request without a table (RES-014): the first zone, in zone order, with room. */
export function chooseZone(world: World, candidate: Candidate, options: ZoneOptions = {}): string {
  const zones = [...world.zones].sort((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : 1));
  const verdicts = zones.map((zone) => ({ zone, verdict: validateZone(world, candidate, zone.id, options) }));
  const fit = verdicts.find((entry) => entry.verdict.ok);
  if (fit) return fit.zone.id;
  const first = verdicts[0]?.verdict;
  if (first && first.candidateReasons.length > 0) refuse(first.candidateReasons, [], 'zoneId');
  const taken = verdicts.filter((entry) => entry.verdict.reasons.every((r) => CHANGED.has(r)));
  if (taken.length > 0) refuse([], [...new Set(taken.flatMap((entry) => entry.verdict.reasons))], 'zoneId');
  throw ApiError.validation([{ field: 'zoneId', code: 'no-zone' }]);
}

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
