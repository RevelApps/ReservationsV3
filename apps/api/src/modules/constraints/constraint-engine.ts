import type { TableAttribute } from '@guestit/contracts';
import { minutesOf, weekdayOf } from '@guestit/backend';
import {
  isSeatBlocked,
  meetsRequirements,
  occupiedTables,
  type Block,
  type SeatCombination,
} from '../floor/floor-rules';
import { type ChannelKey, type DateException, serviceAt, type WeekService } from '../services/service-rules';
import {
  arrivalLoad,
  type CapacityInput,
  OVERRIDABLE,
  type OverridableCode,
  serviceLoad,
  zoneFits,
} from './capacity-rules';

/**
 * The constraint engine (block B11; OPT-001; ADR 0005;
 * TABLE-OPTIMIZATION-ARCHITECTURE §1). The one deterministic answer to "which
 * table assignments are valid for this reservation?". Validation, suggestions
 * and the optimizer all call it; none repeats a rule. Pure functions over
 * plain data: no database, no clock, no AI, no fallback guess. Every
 * discarded seat keeps its reasons (input for explanations, block B20).
 *
 * Scope (register DR-58): the table rules (block B11) and, when the world
 * carries `capacity`, the service limit, arrival pacing and zone capacity
 * (block B12, capacity-rules.ts). Since FEAT-020 (register DR-139, DR-151)
 * also the rules of the reservation type, when the candidate carries one. Existing occupancy and bookings are input;
 * the capacity service reads them under the capacity lock.
 */

// ---- input ----

export interface EngineZone {
  id: string;
  onlineBookable: boolean;
  /** Overbooking margin, whole percent 0–30, only for bookings without a table (CAP-004). */
  overbookPct?: number;
  archived: boolean;
  sortOrder: number;
  /** DR-191 (B): `request` = online bookings here arrive as requests; absent = `instant`. */
  bookingMode?: 'instant' | 'request';
}

export interface EngineTable {
  id: string;
  zoneId: string;
  label: string;
  seats: number;
  minParty: number;
  onlineBookable: boolean;
  /** Not proposed automatically; valid, but flagged (DR-58). */
  excluded: boolean;
  attributes: TableAttribute[];
  sortOrder: number;
  archived: boolean;
}

export interface EngineCombination extends SeatCombination {
  zoneId: string;
  name: string;
  seats: number;
  minParty: number;
  onlineBookable: boolean;
  archived: boolean;
}

/** An existing booking holding a seat for [startsAt, endsAt) plus the turn time. */
export interface Occupancy {
  /** The reservation (or hold) it belongs to; the candidate's own reservation and hold are ignored. */
  reservationId: string;
  seatId: string;
  startsAt: Date;
  endsAt: Date;
}

export interface World {
  zones: EngineZone[];
  tables: EngineTable[];
  combinations: EngineCombination[];
  blocks: Block[];
  services: WeekService[];
  exceptions: DateException[];
  /** Minutes a table needs after a stay before the next one (turn time / buffer). */
  turnMinutes: number;
  occupancies: Occupancy[];
  /** Block B12: the service limit, arrival pacing and zone capacity; without it only the table rules apply. */
  capacity?: CapacityInput;
}

/** One allowed weekday of a reservation type, with an optional arrival window (both ends inclusive, HH:MM). */
export interface TypeDay {
  /** ISO weekday, 1 = Monday … 7 = Sunday (the repository convention). */
  weekday: number;
  from: string | null;
  until: string | null;
}

/**
 * The availability rules of a reservation type (FEAT-020; register DR-139):
 * the zones it may sit in and the weekdays, each with an arrival window,
 * it may arrive on. An empty list is no restriction.
 */
export interface TypeRule {
  zoneIds: string[];
  days: TypeDay[];
  /** DR-191 (K): the arrival's local date must lie in [validFrom, validUntil]; null or absent = no limit. */
  validFrom?: string | null;
  validUntil?: string | null;
}

export interface Candidate {
  /** Set when an existing reservation is re-validated; its own occupancy is ignored. */
  reservationId?: string;
  /** The arrival on the location's wall clock, and as an instant. */
  date: string;
  time: string;
  startsAt: Date;
  durationMinutes: number;
  partySize: number;
  channel: ChannelKey;
  /** Attributes the reservation requires; only the hard ones (wheelchair) restrict. */
  requiredAttributes: TableAttribute[];
  /** A hold being consumed; it is not counted against itself. */
  holdId?: string;
  /** Staff overrides with `reservation.overbook` and a reason (CAP-007); a table in use is never waived. */
  overrides?: OverridableCode[];
  /**
   * An online request for a party above the online maximum (RES-014; block
   * B13): it arrives without a table, the team judges the arrival and service
   * limits when confirming, and it does not need a table it fits at. Zone
   * capacity stays hard (prototype `groepsaanvraag`).
   */
  groupRequest?: boolean;
  /** FEAT-020: the rules of the reservation's type; without it the type has no effect. */
  typeRule?: TypeRule;
  /**
   * DR-191 (A): false skips the zones of the arrival's service — a change that
   * moves neither the seat, the zone nor the arrival, so a link changed later
   * never blocks an unrelated edit (PRODUCT-DECISIONS § 6). Applied by default.
   */
  serviceZones?: boolean;
  /**
   * DR-191 (A): the zone the reservation already sits in (the optimizer). The
   * service's zone rule never pushes a booking out of it: a link changed later
   * never moves an existing booking silently.
   */
  keepZoneId?: string;
  /**
   * DR-207: the seat the reservation already has, with the party it has there.
   * While the party does not grow, its size and online setting never refuse it,
   * so a table staff gave on purpose survives a later change of the time.
   */
  keepSeat?: { seatId: string; partySize: number };
  /**
   * DR-210: the zone the reservation already waits in without a table, with the
   * party it has there. While the party does not grow, a later change is never
   * refused because no single table of the zone is large enough.
   */
  keepZone?: { zoneId: string; partySize: number };
  /**
   * DR-210: false when staff only give a saved booking another table: its
   * arrival, party, stay and type stay, so the opening hours, the arrival
   * pacing and the service limit are not judged again. Applied by default.
   */
  timeLimits?: boolean;
}

// ---- output ----

/** Why the reservation itself cannot be seated at that moment, whatever the seat. */
export type CandidateReason =
  'outside-service' | 'arrival-cap' | 'service-cap' | 'type-day' | 'type-time' | 'type-period';

/** Why one seat is not valid. */
export type SeatReason =
  | 'archived'
  | 'zone-archived'
  | 'not-online'
  | 'too-small'
  | 'below-minimum'
  | 'attribute-missing'
  | 'blocked'
  | 'occupied'
  | 'zone-cap'
  /** FEAT-020: the reservation's type may not sit in this zone (overridable, DR-139). */
  | 'type-zone'
  /** DR-191 (A): the arrival's service does not seat guests in this zone (overridable). */
  | 'service-zone';

/** Valid, but worth knowing; suggestions skip `excluded` seats (DR-58). */
/** DR-191 (T): `blocked` = a blocked table a staff override waives (never online, never proposed). */
/** DR-207: `too-small` = staff seat the party here on purpose, or it already sits here (never proposed). */
export type SeatWarning = 'below-minimum' | 'excluded' | 'blocked' | 'too-small';

export interface Seat {
  seatId: string;
  kind: 'table' | 'combination';
  zoneId: string;
  name: string;
  tableIds: string[];
  seats: number;
  minParty: number;
}

export interface FeasibleSeat extends Seat {
  warnings: SeatWarning[];
}

export interface DiscardedSeat extends Seat {
  reasons: SeatReason[];
}

export interface FeasibleSet {
  /** Empty when there are candidate reasons. */
  feasible: FeasibleSeat[];
  discarded: DiscardedSeat[];
  candidateReasons: CandidateReason[];
  /** Candidate reasons waived by an override; recorded in the audit. */
  overridden: OverridableCode[];
}

export interface SeatVerdict {
  ok: boolean;
  candidateReasons: CandidateReason[];
  /** Candidate reasons and, for this seat, the type's zone rule waived by an override. */
  overridden: OverridableCode[];
  reasons: (SeatReason | 'unknown-seat')[];
  warnings: SeatWarning[];
}

/** The input contradicts itself; the engine refuses to answer rather than guess (acceptance 4). */
export class ConstraintEngineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConstraintEngineError';
  }
}

// ---- the engine ----

const MINUTE = 60_000;

/** Every seat of the location, in a stable order: zone order, tables before combinations, sort order, name, id. */
export function seatsOf(world: World): Seat[] {
  const zoneOrder = new Map(world.zones.map((zone) => [zone.id, zone.sortOrder]));
  const seats: (Seat & { sortOrder: number })[] = [
    ...world.tables.map((table) => ({
      seatId: table.id,
      kind: 'table' as const,
      zoneId: table.zoneId,
      name: table.label,
      tableIds: [table.id],
      seats: table.seats,
      minParty: table.minParty,
      sortOrder: table.sortOrder,
    })),
    ...world.combinations.map((combination) => ({
      seatId: combination.id,
      kind: 'combination' as const,
      zoneId: combination.zoneId,
      name: combination.name,
      tableIds: [...combination.tableIds],
      seats: combination.seats,
      minParty: combination.minParty,
      sortOrder: 0,
    })),
  ];
  const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return seats
    .sort(
      (a, b) =>
        (zoneOrder.get(a.zoneId) ?? 0) - (zoneOrder.get(b.zoneId) ?? 0) ||
        compare(a.zoneId, b.zoneId) ||
        (a.kind === b.kind ? 0 : a.kind === 'table' ? -1 : 1) ||
        a.sortOrder - b.sortOrder ||
        compare(a.name, b.name) ||
        compare(a.seatId, b.seatId),
    )
    .map(({ sortOrder: _sortOrder, ...seat }) => seat);
}

/** The feasible set of one reservation: every valid seat, and every discarded one with its reasons. */
export function feasibleSet(world: World, candidate: Candidate): FeasibleSet {
  const context = prepare(world, candidate);
  const feasible: FeasibleSeat[] = [];
  const discarded: DiscardedSeat[] = [];
  for (const seat of context.seats) {
    const { reasons, warnings } = judge(context, seat);
    if (reasons.length === 0 && context.candidateReasons.length === 0) feasible.push({ ...seat, warnings });
    else discarded.push({ ...seat, reasons });
  }
  return { feasible, discarded, candidateReasons: context.candidateReasons, overridden: context.overridden };
}

/**
 * Is one seat valid for the reservation? Reservation validation (block B13)
 * calls this; it agrees with `feasibleSet` by construction and by test
 * (acceptance 1).
 */
export function validateSeat(world: World, candidate: Candidate, seatId: string): SeatVerdict {
  const context = prepare(world, candidate);
  const seat = context.seatById.get(seatId);
  if (!seat) {
    return {
      ok: false,
      candidateReasons: context.candidateReasons,
      overridden: context.overridden,
      reasons: ['unknown-seat'],
      warnings: [],
    };
  }
  const { reasons, warnings, chosen } = judge(context, seat);
  return {
    ok: reasons.length === 0 && context.candidateReasons.length === 0,
    candidateReasons: context.candidateReasons,
    overridden: [
      ...withZoneWaiver(context, seat.zoneId),
      ...(warnings.includes('blocked') ? (['blocked'] as const) : []),
      ...(chosen ? (['too-small'] as const) : []),
    ],
    reasons,
    warnings,
  };
}

/** Why a zone cannot carry a booking without a table. */
export type ZoneReason =
  'unknown-zone' | 'zone-archived' | 'not-online' | 'no-fitting-seat' | 'zone-cap' | 'type-zone' | 'service-zone';

export interface ZoneVerdict {
  ok: boolean;
  candidateReasons: CandidateReason[];
  overridden: OverridableCode[];
  reasons: ZoneReason[];
}

/**
 * Can the reservation claim capacity in a zone without a table (CAP-008;
 * prototype `zoneGeschikt` and `zoneRuimte`)? The zone is live, open for the
 * channel, has a live table or combination the party fits at, and its load
 * plus the party stays within its seats plus the margin (when switched on).
 * A table is assigned later; nothing here picks one. DR-210: staff may keep a
 * party larger than every table of the zone here on purpose (`too-small`) and
 * give it its tables later.
 */
export interface ZoneOptions {
  /**
   * ZC item 6 (Codex): for a time proposal and its acceptance, a party with
   * a stored table requirement (block B19), such as a wheelchair-accessible
   * table, needs a table in the zone that meets it, is free for the stay and,
   * online, takes the party (its minimum party).
   */
  requiredAttributes?: boolean;
}

export function validateZone(
  world: World,
  candidate: Candidate,
  zoneId: string,
  options: ZoneOptions = {},
): ZoneVerdict {
  const context = prepare(world, candidate);
  let chosen = false;
  const verdict = (reasons: ZoneReason[]): ZoneVerdict => ({
    ok: reasons.length === 0 && context.candidateReasons.length === 0,
    candidateReasons: context.candidateReasons,
    overridden: [
      ...(context.zones.has(zoneId) ? withZoneWaiver(context, zoneId) : context.overridden),
      ...(chosen ? (['too-small'] as const) : []),
    ],
    reasons,
  });
  const zone = context.zones.get(zoneId);
  if (!zone) return verdict(['unknown-zone']);
  const reasons: ZoneReason[] = [];
  if (zone.archived) reasons.push('zone-archived');
  if (typeForbidsZone(context, zoneId)) reasons.push('type-zone');
  if (serviceForbidsZone(context, zoneId)) reasons.push('service-zone');
  const online = candidate.channel === 'online';
  if (online && !zone.onlineBookable) reasons.push('not-online');
  const fits = context.seats.some((seat) => {
    if (seat.zoneId !== zoneId || seat.seats < candidate.partySize) return false;
    const members = seat.tableIds.map((id) => context.tables.get(id)!);
    const combination = seat.kind === 'combination' ? context.combinations.get(seat.seatId)! : null;
    if (combination?.archived || members.some((table) => table.archived)) return false;
    if (options.requiredAttributes && candidate.requiredAttributes.length > 0) {
      if (!members.every((table) => meetsRequirements(table.attributes, candidate.requiredAttributes))) return false;
      // Codex: such a table counts only when it is free for the stay: not held by another booking, not blocked.
      if (seat.tableIds.some((id) => context.taken.has(id))) return false;
      if (isSeatBlocked(seat.seatId, context.from, context.to, world.combinations, world.blocks)) return false;
      // Online, the seat's minimum party is hard (DR-58), as in the seat check.
      if (online && candidate.partySize < seat.minParty) return false;
    }
    return !online || ((combination?.onlineBookable ?? true) && members.every((table) => table.onlineBookable));
  });
  const waits = candidate.keepZone?.zoneId === zoneId && candidate.partySize <= candidate.keepZone.partySize;
  if (!fits && !candidate.groupRequest && !waits) {
    if ((candidate.overrides ?? []).includes('too-small')) chosen = true;
    else reasons.push('no-fitting-seat');
  }
  if (world.capacity && !zoneFits(world, world.capacity, candidate, zoneId, false)) reasons.push('zone-cap');
  return verdict(reasons);
}

// ---- DR-191 (B): request zones ----

/** Online bookings in this zone arrive as requests; staff bookings are confirmed at once. */
export function isRequestZone(world: World, zoneId: string): boolean {
  return world.zones.find((zone) => zone.id === zoneId)?.bookingMode === 'request';
}

/** What a request in a request zone tolerates: the team judges these when it confirms (as a large-party request). */
const REQUEST_TOLERATES = new Set<string>(['arrival-cap', 'service-cap', 'zone-cap']);

/**
 * Can an online booking arrive as a request in this request zone? The zone is
 * live, open online and for the service, and has a live table or combination
 * the party fits at (static: never whether one is free). Arrival pacing, the
 * service limit and the zone's load are left to the team, so the guest learns
 * nothing about free tables and two requests for the same evening never push
 * each other out: confirming one onto a table is the full check, which finds
 * a table the other already took.
 */
export function requestZoneOpen(world: World, candidate: Candidate, zoneId: string): boolean {
  if (!isRequestZone(world, zoneId)) return false;
  const verdict = validateZone(world, candidate, zoneId);
  return (
    verdict.candidateReasons.every((reason) => REQUEST_TOLERATES.has(reason)) &&
    verdict.reasons.every((reason) => REQUEST_TOLERATES.has(reason))
  );
}

// ---- internals ----

interface Context {
  world: World;
  candidate: Candidate;
  seats: Seat[];
  seatById: Map<string, Seat>;
  zones: Map<string, EngineZone>;
  tables: Map<string, EngineTable>;
  combinations: Map<string, EngineCombination>;
  candidateReasons: CandidateReason[];
  overridden: OverridableCode[];
  /** DR-191 (A): the zones of the arrival's service; empty = every zone. */
  serviceZoneIds: string[];
  /** DR-198: whether a seat that takes the party by its own minimum is valid; computed once, when needed. */
  compliantFree?: boolean;
  from: Date;
  to: Date;
  /** Tables held by other bookings in a way that collides with the candidate (turn time included). */
  taken: Set<string>;
  /**
   * Zone capacity with a table per zone, computed once per check: it depends
   * only on the world, the candidate and the zone, never on the seat (block
   * B26: a check judged it again for every seat of the zone).
   */
  zoneFit: Map<string, boolean>;
}

/**
 * The floor plan of a world — zones, tables and combinations, checked, with
 * its seats and look-ups (block B26). It is the same for every check against
 * the same arrays, so it is built once per `world.tables` array and rebuilt
 * whenever the zones, tables or combinations arrays are different ones; the
 * planner checks one floor plan hundreds of times. Worlds are never changed
 * in place (every caller builds a new world per request).
 */
interface FloorPlan {
  zonesArray: World['zones'];
  combinationsArray: World['combinations'];
  zoneIds: Set<string>;
  seatIds: Set<string>;
  seats: Seat[];
  seatById: Map<string, Seat>;
  zones: Map<string, EngineZone>;
  tables: Map<string, EngineTable>;
  combinations: Map<string, EngineCombination>;
}

const floorPlans = new WeakMap<World['tables'], FloorPlan>();

function floorPlanOf(world: World): FloorPlan {
  const cached = floorPlans.get(world.tables);
  if (cached && cached.zonesArray === world.zones && cached.combinationsArray === world.combinations) return cached;
  const fail = (message: string): never => {
    throw new ConstraintEngineError(message);
  };
  const zoneIds = new Set(world.zones.map((zone) => zone.id));
  const tables = new Map(world.tables.map((table) => [table.id, table]));
  const seatIds = new Set<string>();
  for (const table of world.tables) {
    if (seatIds.has(table.id)) fail(`seat ${table.id} appears twice`);
    seatIds.add(table.id);
    if (!zoneIds.has(table.zoneId)) fail(`table ${table.id} is in an unknown zone`);
  }
  for (const combination of world.combinations) {
    if (seatIds.has(combination.id)) fail(`seat ${combination.id} appears twice`);
    seatIds.add(combination.id);
    if (!zoneIds.has(combination.zoneId)) fail(`combination ${combination.id} is in an unknown zone`);
    if (new Set(combination.tableIds).size < 2) fail(`combination ${combination.id} has fewer than two tables`);
    for (const tableId of combination.tableIds) {
      const table = tables.get(tableId);
      if (!table) fail(`combination ${combination.id} names an unknown table`);
      else if (table.zoneId !== combination.zoneId) fail(`combination ${combination.id} spans zones`);
    }
  }
  const seats = seatsOf(world);
  const plan: FloorPlan = {
    zonesArray: world.zones,
    combinationsArray: world.combinations,
    zoneIds,
    seatIds,
    seats,
    seatById: new Map(seats.map((seat) => [seat.seatId, seat])),
    zones: new Map(world.zones.map((zone) => [zone.id, zone])),
    tables,
    combinations: new Map(world.combinations.map((combination) => [combination.id, combination])),
  };
  floorPlans.set(world.tables, plan);
  return plan;
}

function prepare(world: World, candidate: Candidate): Context {
  const plan = check(world, candidate);
  const seats = plan.seats;
  const from = candidate.startsAt;
  const to = new Date(from.getTime() + candidate.durationMinutes * MINUTE);
  const found: CandidateReason[] = [];
  // DR-210: another table for a saved booking brings no guest more and moves no arrival.
  const judgesTime = candidate.timeLimits !== false;
  // Opening hours, services, channel windows and date exceptions (block B09).
  if (judgesTime && !serviceAt(candidate.date, candidate.time, world.services, world.exceptions, candidate.channel)) {
    found.push('outside-service');
  }
  // FEAT-020: the type's weekdays and arrival window, on the arrival's calendar date.
  if (candidate.typeRule) found.push(...typeReasons(candidate.typeRule, candidate.date, candidate.time));
  if (world.capacity) {
    // Arrival pacing (CAP-005) and the service limit (CAP-001), shared by every channel.
    const arrivals = arrivalLoad(world.capacity, candidate);
    if (judgesTime && !candidate.groupRequest) {
      if (arrivals && arrivals.load + candidate.partySize > arrivals.max) found.push('arrival-cap');
      const service = serviceLoad(world, world.capacity, candidate);
      if (service && service.load + candidate.partySize > service.limit) found.push('service-cap');
    }
  }
  const waived = new Set<string>(candidate.overrides ?? []);
  const candidateReasons = found.filter((reason) => !waived.has(reason));
  const overridden: OverridableCode[] = found.filter((reason) => waived.has(reason));
  return {
    world,
    candidate,
    seats,
    seatById: plan.seatById,
    zones: plan.zones,
    tables: plan.tables,
    combinations: plan.combinations,
    candidateReasons,
    overridden,
    serviceZoneIds: serviceZonesOf(world, candidate),
    from,
    to,
    taken: takenTables(world, candidate, from, to),
    zoneFit: new Map(),
  };
}

/**
 * Two stays collide when each starts before the other ends plus the turn time
 * (prototype `overlaps`): the turn time belongs to the end of both.
 */
function takenTables(world: World, candidate: Candidate, from: Date, to: Date): Set<string> {
  const turn = world.turnMinutes * MINUTE;
  const taken = new Set<string>();
  for (const occupancy of world.occupancies) {
    if (occupancy.reservationId === candidate.reservationId || occupancy.reservationId === candidate.holdId) continue;
    const collides =
      from.getTime() < occupancy.endsAt.getTime() + turn && occupancy.startsAt.getTime() < to.getTime() + turn;
    if (!collides) continue;
    for (const tableId of occupiedTables(occupancy.seatId, world.combinations)) taken.add(tableId);
  }
  return taken;
}

function judge(
  context: Context,
  seat: Seat,
): {
  reasons: SeatReason[];
  warnings: SeatWarning[];
  /** DR-207: the `too-small` override was needed for this seat. */
  chosen: boolean;
} {
  const { candidate, world } = context;
  const reasons: SeatReason[] = [];
  const warnings: SeatWarning[] = [];
  const zone = context.zones.get(seat.zoneId)!;
  const members = seat.tableIds.map((id) => context.tables.get(id)!);
  const combination = seat.kind === 'combination' ? context.combinations.get(seat.seatId)! : null;
  // DR-207, DR-210: staff seat this party here on purpose (table.assign, audited), or it already sits here.
  const onPurpose = (candidate.overrides ?? []).includes('too-small');
  const kept = candidate.keepSeat?.seatId === seat.seatId && candidate.partySize <= candidate.keepSeat.partySize;
  let chosen = false;
  const refuse = (reason: SeatReason, waivable: boolean) => {
    if (kept && waivable) return;
    if (onPurpose) chosen = true;
    else reasons.push(reason);
  };

  // Closed zones; blocked or archived tables (a combination with an archived member is not valid).
  if ((combination?.archived ?? false) || members.some((table) => table.archived)) reasons.push('archived');
  if (zone.archived) reasons.push('zone-archived');
  // FEAT-020: a zone the reservation's type may not sit in (overridable, DR-139).
  if (typeForbidsZone(context, seat.zoneId)) reasons.push('type-zone');
  // DR-191 (A): a zone the arrival's service does not seat guests in (overridable).
  if (serviceForbidsZone(context, seat.zoneId)) reasons.push('service-zone');
  // Online bookable: the seat, its zone and, for a combination, every member (prototype `seatOnline`).
  if (candidate.channel === 'online') {
    const online =
      zone.onlineBookable &&
      (combination ? combination.onlineBookable : true) &&
      members.every((table) => table.onlineBookable);
    if (!online) refuse('not-online', true);
  }
  // Capacity and party size: the maximum is always hard; below the minimum is hard online and a warning for staff (DR-58),
  // unless the location's soft minimum lets an online party below it (DR-198).
  // DR-207: unless staff choose the table on purpose.
  if (candidate.partySize > seat.seats) {
    refuse('too-small', true);
    if (onPurpose || kept) warnings.push('too-small');
  }
  if (candidate.partySize < seat.minParty) {
    if (candidate.channel !== 'online' || onPurpose || kept || softMinimumAllows(context, seat)) {
      warnings.push('below-minimum');
    } else reasons.push('below-minimum');
  }
  // Accessibility and required attributes: every table of the seat must have the hard ones.
  if (!members.every((table) => meetsRequirements(table.attributes, candidate.requiredAttributes))) {
    reasons.push('attribute-missing');
  }
  // Operational blocks cover the stay itself, [start, end).
  // DR-191 (T): staff may seat a guest at a blocked table with an override (reservation.overbook, a reason, audited).
  if (isSeatBlocked(seat.seatId, context.from, context.to, world.combinations, world.blocks)) {
    if (candidate.channel !== 'online' && (candidate.overrides ?? []).includes('blocked')) warnings.push('blocked');
    else reasons.push('blocked');
  }
  // Table occupancy, through combinations, with duration and turn time.
  if (seat.tableIds.some((id) => context.taken.has(id))) reasons.push('occupied');
  // Zone capacity with a table: the zone's seats, never the margin (CAP-002, CAP-004).
  if (world.capacity) {
    let fits = context.zoneFit.get(seat.zoneId);
    if (fits === undefined) {
      fits = zoneFits(world, world.capacity, candidate, seat.zoneId, true);
      context.zoneFit.set(seat.zoneId, fits);
    }
    if (!fits) refuse('zone-cap', false);
  }
  // Not proposed automatically: valid, flagged.
  if (members.some((table) => table.excluded)) warnings.push('excluded');
  return { reasons, warnings, chosen };
}

/**
 * DR-198 (FEAT-038): the soft online minimum. A seat whose minimum the party
 * is below is allowed online only when the location switched it on, the seat
 * leaves at most the allowed empty seats, and no seat that takes the party by
 * its own minimum passes every other rule. So every seat that fits the
 * minimum is used first, in availability, holds and bookings alike, and a
 * far larger table (a private room) is never given to a small party.
 */
function softMinimumAllows(context: Context, seat: Seat): boolean {
  const extra = context.world.capacity?.settings.softMinimumExtraSeats ?? null;
  if (extra === null || extra < 1) return false;
  if (seat.seats - context.candidate.partySize > extra) return false;
  if (context.compliantFree === undefined) {
    // A seat the party meets the minimum of never reaches this function again, so this does not recurse.
    context.compliantFree = context.seats.some(
      (other) => context.candidate.partySize >= other.minParty && judge(context, other).reasons.length === 0,
    );
  }
  return !context.compliantFree;
}

/**
 * The type's day and time rules for an arrival (FEAT-020): the weekday of the
 * arrival's calendar date must be one of the type's days (none listed = every
 * day), and the time within that day's arrival window when it has one.
 */
export function typeReasons(rule: TypeRule, date: string, time: string): ('type-day' | 'type-time' | 'type-period')[] {
  // DR-191 (K): dates as YYYY-MM-DD compare as text; both ends inclusive.
  if ((rule.validFrom && date < rule.validFrom) || (rule.validUntil && date > rule.validUntil)) return ['type-period'];
  if (rule.days.length === 0) return [];
  const day = rule.days.find((d) => d.weekday === weekdayOf(date));
  if (!day) return ['type-day'];
  const at = minutesOf(time);
  if (day.from !== null && at < minutesOf(day.from)) return ['type-time'];
  if (day.until !== null && at > minutesOf(day.until)) return ['type-time'];
  return [];
}

/** May the reservation's type sit in this zone? No zones listed = every zone. */
export function typeAllowsZone(rule: TypeRule | undefined, zoneId: string): boolean {
  return !rule || rule.zoneIds.length === 0 || rule.zoneIds.includes(zoneId);
}

/** The zone rule refuses the zone, and no override waives it. */
function typeForbidsZone(context: Context, zoneId: string): boolean {
  if (typeAllowsZone(context.candidate.typeRule, zoneId)) return false;
  return !(context.candidate.overrides ?? []).includes('type-zone');
}

/**
 * DR-191 (A): the zones of the service the arrival belongs to — the same
 * classification the capacity check records (`serviceAt` without a channel:
 * when two services overlap, the one with priority). Empty = every zone, also
 * outside every service and when the candidate skips the rule. An archived
 * service never decides (review round 3): it still classifies a booking, but a
 * live service that replaced it sets the zones.
 */
function serviceZonesOf(world: World, candidate: Candidate): string[] {
  if (candidate.serviceZones === false) return [];
  const live = world.services.filter((service) => !service.archived);
  return serviceAt(candidate.date, candidate.time, live, world.exceptions)?.day.service.zoneIds ?? [];
}

/** May the service seat guests in this zone? No zones linked = every zone. */
export function serviceAllowsZone(serviceZoneIds: readonly string[], zoneId: string): boolean {
  return serviceZoneIds.length === 0 || serviceZoneIds.includes(zoneId);
}

/** The service's zone rule refuses the zone, and no override waives it. */
function serviceForbidsZone(context: Context, zoneId: string): boolean {
  if (serviceAllowsZone(context.serviceZoneIds, zoneId) || context.candidate.keepZoneId === zoneId) return false;
  return !(context.candidate.overrides ?? []).includes('service-zone');
}

/** The overridden codes of a check of one seat or zone: a zone rule counts when it was waived for that zone. */
function withZoneWaiver(context: Context, zoneId: string): OverridableCode[] {
  const overrides = context.candidate.overrides ?? [];
  const waived: OverridableCode[] = [...context.overridden];
  if (!typeAllowsZone(context.candidate.typeRule, zoneId) && overrides.includes('type-zone')) waived.push('type-zone');
  const serviceAllows = serviceAllowsZone(context.serviceZoneIds, zoneId) || context.candidate.keepZoneId === zoneId;
  if (!serviceAllows && overrides.includes('service-zone')) {
    waived.push('service-zone');
  }
  return waived;
}

/** Refuse input that contradicts itself instead of guessing (acceptance 4). */
function check(world: World, candidate: Candidate): FloorPlan {
  const fail = (message: string): never => {
    throw new ConstraintEngineError(message);
  };
  if (!Number.isInteger(candidate.partySize) || candidate.partySize < 1) fail('party size must be a whole number ≥ 1');
  if (!Number.isInteger(candidate.durationMinutes) || candidate.durationMinutes < 1) {
    fail('duration must be a whole number of minutes ≥ 1');
  }
  if (Number.isNaN(candidate.startsAt.getTime())) fail('the arrival instant is invalid');
  if (!Number.isInteger(world.turnMinutes) || world.turnMinutes < 0) fail('turn time must be ≥ 0');
  const plan = floorPlanOf(world);
  const zones = plan.zoneIds;
  const ids = plan.seatIds;
  for (const day of candidate.typeRule?.days ?? []) {
    if (!Number.isInteger(day.weekday) || day.weekday < 1 || day.weekday > 7) fail('a type weekday must be 1–7');
  }
  for (const code of candidate.overrides ?? []) {
    if (!(OVERRIDABLE as readonly string[]).includes(code)) fail(`${String(code)} cannot be overridden`);
  }
  for (const booking of world.capacity?.bookings ?? []) {
    if (!zones.has(booking.zoneId)) fail('a booking is in an unknown zone');
    if (booking.seatId !== null && !ids.has(booking.seatId)) fail('a booking holds an unknown seat');
    if (!(booking.endsAt.getTime() > booking.startsAt.getTime())) fail('a booking ends before it starts');
  }
  for (const occupancy of world.occupancies) {
    if (!ids.has(occupancy.seatId)) fail(`an occupancy holds an unknown seat`);
    if (!(occupancy.endsAt.getTime() > occupancy.startsAt.getTime())) fail('an occupancy ends before it starts');
  }
  return plan;
}
