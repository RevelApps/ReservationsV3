import type { TableAttribute } from '@guestit/contracts';
import {
  isSeatBlocked,
  meetsRequirements,
  occupiedTables,
  type Block,
  type SeatCombination,
} from '../floor/floor-rules';
import { type ChannelKey, type DateException, serviceAt, type WeekService } from '../services/service-rules';

/**
 * The constraint engine (block B11; OPT-001; ADR 0005;
 * TABLE-OPTIMIZATION-ARCHITECTURE §1). The one deterministic answer to "which
 * table assignments are valid for this reservation?". Validation, suggestions
 * and the optimizer all call it; none repeats a rule. Pure functions over
 * plain data: no database, no clock, no AI, no fallback guess. Every
 * discarded seat keeps its reasons (input for explanations, block B20).
 *
 * Scope (register DR-58): the table rules. The service limit and zone
 * capacity are added inside this engine by block B12. Existing occupancy is
 * input; block B12 reads it from `table_assignment`.
 */

// ---- input ----

export interface EngineZone {
  id: string;
  onlineBookable: boolean;
  archived: boolean;
  sortOrder: number;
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
  /** The reservation it belongs to; the candidate's own one is ignored. */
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
}

// ---- output ----

/** Why the reservation itself cannot be seated at that moment, whatever the seat. */
export type CandidateReason = 'outside-service';

/** Why one seat is not valid. */
export type SeatReason =
  | 'archived'
  | 'zone-archived'
  | 'not-online'
  | 'too-small'
  | 'below-minimum'
  | 'attribute-missing'
  | 'blocked'
  | 'occupied';

/** Valid, but worth knowing; suggestions skip `excluded` seats (DR-58). */
export type SeatWarning = 'below-minimum' | 'excluded';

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
}

export interface SeatVerdict {
  ok: boolean;
  candidateReasons: CandidateReason[];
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
  return { feasible, discarded, candidateReasons: context.candidateReasons };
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
    return { ok: false, candidateReasons: context.candidateReasons, reasons: ['unknown-seat'], warnings: [] };
  }
  const { reasons, warnings } = judge(context, seat);
  return {
    ok: reasons.length === 0 && context.candidateReasons.length === 0,
    candidateReasons: context.candidateReasons,
    reasons,
    warnings,
  };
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
  from: Date;
  to: Date;
  /** Tables held by other bookings in a way that collides with the candidate (turn time included). */
  taken: Set<string>;
}

function prepare(world: World, candidate: Candidate): Context {
  check(world, candidate);
  const seats = seatsOf(world);
  const from = candidate.startsAt;
  const to = new Date(from.getTime() + candidate.durationMinutes * MINUTE);
  const candidateReasons: CandidateReason[] = [];
  // Opening hours, services, channel windows and date exceptions (block B09).
  if (!serviceAt(candidate.date, candidate.time, world.services, world.exceptions, candidate.channel)) {
    candidateReasons.push('outside-service');
  }
  return {
    world,
    candidate,
    seats,
    seatById: new Map(seats.map((seat) => [seat.seatId, seat])),
    zones: new Map(world.zones.map((zone) => [zone.id, zone])),
    tables: new Map(world.tables.map((table) => [table.id, table])),
    combinations: new Map(world.combinations.map((combination) => [combination.id, combination])),
    candidateReasons,
    from,
    to,
    taken: takenTables(world, candidate, from, to),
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
    if (candidate.reservationId !== undefined && occupancy.reservationId === candidate.reservationId) continue;
    const collides =
      from.getTime() < occupancy.endsAt.getTime() + turn && occupancy.startsAt.getTime() < to.getTime() + turn;
    if (!collides) continue;
    for (const tableId of occupiedTables(occupancy.seatId, world.combinations)) taken.add(tableId);
  }
  return taken;
}

function judge(context: Context, seat: Seat): { reasons: SeatReason[]; warnings: SeatWarning[] } {
  const { candidate, world } = context;
  const reasons: SeatReason[] = [];
  const warnings: SeatWarning[] = [];
  const zone = context.zones.get(seat.zoneId)!;
  const members = seat.tableIds.map((id) => context.tables.get(id)!);
  const combination = seat.kind === 'combination' ? context.combinations.get(seat.seatId)! : null;

  // Closed zones; blocked or archived tables (a combination with an archived member is not valid).
  if ((combination?.archived ?? false) || members.some((table) => table.archived)) reasons.push('archived');
  if (zone.archived) reasons.push('zone-archived');
  // Online bookable: the seat, its zone and, for a combination, every member (prototype `seatOnline`).
  if (candidate.channel === 'online') {
    const online =
      zone.onlineBookable &&
      (combination ? combination.onlineBookable : true) &&
      members.every((table) => table.onlineBookable);
    if (!online) reasons.push('not-online');
  }
  // Capacity and party size: the maximum is always hard; below the minimum is hard online and a warning for staff (DR-58).
  if (candidate.partySize > seat.seats) reasons.push('too-small');
  if (candidate.partySize < seat.minParty) {
    if (candidate.channel === 'online') reasons.push('below-minimum');
    else warnings.push('below-minimum');
  }
  // Accessibility and required attributes: every table of the seat must have the hard ones.
  if (!members.every((table) => meetsRequirements(table.attributes, candidate.requiredAttributes))) {
    reasons.push('attribute-missing');
  }
  // Operational blocks cover the stay itself, [start, end).
  if (isSeatBlocked(seat.seatId, context.from, context.to, world.combinations, world.blocks)) reasons.push('blocked');
  // Table occupancy, through combinations, with duration and turn time.
  if (seat.tableIds.some((id) => context.taken.has(id))) reasons.push('occupied');
  // Not proposed automatically: valid, flagged.
  if (members.some((table) => table.excluded)) warnings.push('excluded');
  return { reasons, warnings };
}

/** Refuse input that contradicts itself instead of guessing (acceptance 4). */
function check(world: World, candidate: Candidate): void {
  const fail = (message: string): never => {
    throw new ConstraintEngineError(message);
  };
  if (!Number.isInteger(candidate.partySize) || candidate.partySize < 1) fail('party size must be a whole number ≥ 1');
  if (!Number.isInteger(candidate.durationMinutes) || candidate.durationMinutes < 1) {
    fail('duration must be a whole number of minutes ≥ 1');
  }
  if (Number.isNaN(candidate.startsAt.getTime())) fail('the arrival instant is invalid');
  if (!Number.isInteger(world.turnMinutes) || world.turnMinutes < 0) fail('turn time must be ≥ 0');
  const zones = new Set(world.zones.map((zone) => zone.id));
  const tables = new Map(world.tables.map((table) => [table.id, table]));
  const ids = new Set<string>();
  for (const table of world.tables) {
    if (ids.has(table.id)) fail(`seat ${table.id} appears twice`);
    ids.add(table.id);
    if (!zones.has(table.zoneId)) fail(`table ${table.id} is in an unknown zone`);
  }
  for (const combination of world.combinations) {
    if (ids.has(combination.id)) fail(`seat ${combination.id} appears twice`);
    ids.add(combination.id);
    if (!zones.has(combination.zoneId)) fail(`combination ${combination.id} is in an unknown zone`);
    if (new Set(combination.tableIds).size < 2) fail(`combination ${combination.id} has fewer than two tables`);
    for (const tableId of combination.tableIds) {
      const table = tables.get(tableId);
      if (!table) fail(`combination ${combination.id} names an unknown table`);
      else if (table.zoneId !== combination.zoneId) fail(`combination ${combination.id} spans zones`);
    }
  }
  for (const occupancy of world.occupancies) {
    if (!ids.has(occupancy.seatId)) fail(`an occupancy holds an unknown seat`);
    if (!(occupancy.endsAt.getTime() > occupancy.startsAt.getTime())) fail('an occupancy ends before it starts');
  }
}
