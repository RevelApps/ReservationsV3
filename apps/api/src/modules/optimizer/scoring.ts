import {
  COMPONENT_DIRECTION,
  type OptimizerWeights,
  type PlanScore,
  ScoreComponentKey,
  type TableAttribute,
} from '@guestit/contracts';
import type { Candidate, EngineTable, Seat } from '../constraints/constraint-engine';

/**
 * The optimizer's score (block B19; OPT-002; TABLE-OPTIMIZATION-ARCHITECTURE
 * § 2; register DR-85 a): an explicit sum of weighted components, no opaque
 * call. Higher is better: a component to minimise counts negatively.
 *
 * Units (API-CONTRACT § Optimization endpoints):
 *   seatWaste        empty seat-hours at used seats: (seats − party) × stay in hours
 *   combinationCost  tables joined beyond the first, per reservation on a combination
 *   moveCount        planned reservations whose table differs from their current one
 *   fragmentation    idle hours on a table, inside the service, in gaps too short for a new stay
 *   futureValue      usable free hours on each table × its scarcity (1 / tables with that many seats)
 *   guestPreference  wanted attributes (window, quiet, …) the seat offers, per reservation
 * The other components are 0 until block B21.
 *
 * Per reservation and per table terms are kept separately, so moving one
 * reservation recomputes only its own terms and those of the tables it
 * leaves and takes (the search evaluates thousands of moves).
 */

const HOUR = 3_600_000;

/** One reservation the plan may seat or move. */
export interface PlanItem {
  reservationId: string;
  version: number;
  /** The active assignment, or null without a table. */
  assignmentId: string | null;
  currentSeatId: string | null;
  zoneId: string;
  /** The constraint engine's candidate: own time, stay, party, channel and required attributes. */
  candidate: Candidate;
  /** Attributes the guest asked for or would like (a preference in the score). */
  wanted: TableAttribute[];
}

export interface ScoringContext {
  seats: ReadonlyMap<string, Seat>;
  tables: ReadonlyMap<string, EngineTable>;
  /** The service, from its first arrival to its last arrival plus the shortest stay (ms). */
  window: { from: number; to: number };
  turnMs: number;
  /** A free gap shorter than this (shortest stay plus turn time) can hold no new booking. */
  usableMs: number;
  /** Per live table: 1 / the number of live tables with the same number of seats. */
  scarcity: ReadonlyMap<string, number>;
  /** Every booking the plan may not touch, per physical table, as [from, to + turn) in ms. */
  fixedByTable: ReadonlyMap<string, readonly Interval[]>;
  weights: OptimizerWeights;
}

export interface Interval {
  from: number;
  to: number;
}

type ComponentValues = Record<ScoreComponentKey, number>;

const zero = (): ComponentValues =>
  Object.fromEntries(ScoreComponentKey.options.map((key) => [key, 0])) as ComponentValues;

/** The score of a set of component values. */
export function scoreOf(values: ComponentValues, weights: OptimizerWeights): PlanScore {
  const components = ScoreComponentKey.options.map((key) => {
    const value = round(values[key]);
    const weight = weights[key];
    const sign = COMPONENT_DIRECTION[key] === 'maximise' ? 1 : -1;
    return { key, direction: COMPONENT_DIRECTION[key], value, weight, contribution: round(sign * weight * value) };
  });
  return { total: round(components.reduce((sum, component) => sum + component.contribution, 0)), components };
}

/** The total without rounding, for comparing moves. */
function totalOf(values: ComponentValues, weights: OptimizerWeights): number {
  let total = 0;
  for (const key of ScoreComponentKey.options) {
    total += (COMPONENT_DIRECTION[key] === 'maximise' ? 1 : -1) * weights[key] * values[key];
  }
  return total;
}

const round = (value: number) => Math.round(value * 10_000) / 10_000 || 0;

/**
 * A plan under construction: which seat each item holds, with its component
 * totals kept up to date move by move.
 */
export class PlanState {
  readonly seatOf: (string | null)[];
  private readonly resTerms: ComponentValues[];
  private readonly tableTerms = new Map<string, { fragmentation: number; futureValue: number }>();
  private readonly onTable = new Map<string, Set<number>>();
  /** Per table, how often its holders changed through a kept move (block B26); trial moves leave it as it was. */
  private readonly versions = new Map<string, number>();
  /** How often a kept move put an item in another zone (block B26); zone capacity depends only on that. */
  private zoneMoves = 0;
  private readonly totals = zero();

  constructor(
    private readonly context: ScoringContext,
    readonly items: readonly PlanItem[],
    seats: readonly (string | null)[],
  ) {
    this.seatOf = [...seats];
    this.resTerms = items.map(() => zero());
    items.forEach((_item, index) => {
      const seatId = this.seatOf[index] ?? null;
      if (seatId) for (const tableId of this.tablesOf(seatId)) this.holders(tableId).add(index);
      this.resTerms[index] = this.reservationTerms(index, seatId);
      this.add(this.resTerms[index]!, 1);
    });
    for (const tableId of context.scarcity.keys()) {
      const terms = this.tableTermsFor(tableId);
      this.tableTerms.set(tableId, terms);
      this.totals.fragmentation += terms.fragmentation;
      this.totals.futureValue += terms.futureValue;
    }
  }

  get total(): number {
    return totalOf(this.totals, this.context.weights);
  }

  score(): PlanScore {
    return scoreOf(this.totals, this.context.weights);
  }

  copy(): PlanState {
    return new PlanState(this.context, this.items, this.seatOf);
  }

  /** Puts item `index` on `seatId` (null: without a table) and updates every affected term. */
  move(index: number, seatId: string | null): void {
    const before = this.seatOf[index] ?? null;
    if (before === seatId) return;
    if (this.zoneOf(index, before) !== this.zoneOf(index, seatId)) this.zoneMoves++;
    const touched = new Set<string>();
    if (before) {
      for (const tableId of this.tablesOf(before)) {
        this.holders(tableId).delete(index);
        touched.add(tableId);
      }
    }
    this.seatOf[index] = seatId;
    if (seatId) {
      for (const tableId of this.tablesOf(seatId)) {
        this.holders(tableId).add(index);
        touched.add(tableId);
      }
    }
    this.add(this.resTerms[index]!, -1);
    this.resTerms[index] = this.reservationTerms(index, seatId);
    this.add(this.resTerms[index]!, 1);
    for (const tableId of touched) {
      this.versions.set(tableId, (this.versions.get(tableId) ?? 0) + 1);
      const old = this.tableTerms.get(tableId);
      if (!old) continue;
      const fresh = this.tableTermsFor(tableId);
      this.totals.fragmentation += fresh.fragmentation - old.fragmentation;
      this.totals.futureValue += fresh.futureValue - old.futureValue;
      this.tableTerms.set(tableId, fresh);
    }
  }

  /** The total if item `index` sat on `seatId`; the state is left as it was. */
  totalWith(index: number, seatId: string | null): number {
    const before = this.seatOf[index] ?? null;
    const saved = this.saveVersions([before, seatId]);
    this.move(index, seatId);
    const total = this.total;
    this.move(index, before);
    this.restoreVersions(saved);
    return total;
  }

  /** The total if items `i` and `j` traded seats; the state is left as it was. */
  totalWithSwap(i: number, j: number): number {
    const si = this.seatOf[i] ?? null;
    const sj = this.seatOf[j] ?? null;
    const saved = this.saveVersions([si, sj]);
    this.move(i, sj);
    this.move(j, si);
    const total = this.total;
    this.move(i, si);
    this.move(j, sj);
    this.restoreVersions(saved);
    return total;
  }

  /**
   * A key that changes whenever a kept move changes who sits at one of the
   * seat's tables (block B26): what a trade between two seats does to the
   * score depends only on the items at their tables.
   */
  versionKey(seatId: string): string {
    return this.tablesOf(seatId)
      .map((tableId) => this.versions.get(tableId) ?? 0)
      .join('.');
  }

  /** Changes whenever a kept move changes the zone of an item. */
  get zoneVersion(): number {
    return this.zoneMoves;
  }

  private zoneOf(index: number, seatId: string | null): string {
    return (seatId ? this.context.seats.get(seatId)?.zoneId : undefined) ?? this.items[index]!.zoneId;
  }

  private saveVersions(seatIds: (string | null)[]): [string, number][] {
    const saved: [string, number][] = [['', this.zoneMoves]];
    for (const seatId of seatIds) {
      if (seatId) for (const tableId of this.tablesOf(seatId)) saved.push([tableId, this.versions.get(tableId) ?? 0]);
    }
    return saved;
  }

  private restoreVersions(saved: [string, number][]): void {
    for (const [tableId, version] of saved) {
      if (tableId === '') this.zoneMoves = version;
      else this.versions.set(tableId, version);
    }
  }

  /** The stay of an item as [start, end + turn) in ms. */
  interval(index: number): Interval {
    const candidate = this.items[index]!.candidate;
    const from = candidate.startsAt.getTime();
    return { from, to: from + candidate.durationMinutes * 60_000 + this.context.turnMs };
  }

  private add(values: ComponentValues, sign: 1 | -1): void {
    for (const key of ScoreComponentKey.options) this.totals[key] += sign * values[key];
  }

  private holders(tableId: string): Set<number> {
    let set = this.onTable.get(tableId);
    if (!set) {
      set = new Set();
      this.onTable.set(tableId, set);
    }
    return set;
  }

  private tablesOf(seatId: string): readonly string[] {
    return this.context.seats.get(seatId)?.tableIds ?? [];
  }

  private reservationTerms(index: number, seatId: string | null): ComponentValues {
    const values = zero();
    if (!seatId) return values;
    const item = this.items[index]!;
    const seat = this.context.seats.get(seatId);
    if (!seat) return values;
    const hours = item.candidate.durationMinutes / 60;
    values.seatWaste = Math.max(0, seat.seats - item.candidate.partySize) * hours;
    values.combinationCost = Math.max(0, seat.tableIds.length - 1);
    values.moveCount = item.currentSeatId !== null && item.currentSeatId !== seatId ? 1 : 0;
    const members = seat.tableIds.map((id) => this.context.tables.get(id));
    values.guestPreference = item.wanted.filter((attribute) =>
      members.every((table) => table?.attributes.includes(attribute) ?? false),
    ).length;
    return values;
  }

  /** Fragmentation and future value of one table, from its fixed bookings and the items on it now. */
  private tableTermsFor(tableId: string): { fragmentation: number; futureValue: number } {
    const { window, usableMs } = this.context;
    const intervals: Interval[] = [...(this.context.fixedByTable.get(tableId) ?? [])];
    for (const index of this.onTable.get(tableId) ?? []) intervals.push(this.interval(index));
    const { fragmented, usable } = splitGaps(intervals, window, usableMs);
    return {
      fragmentation: fragmented / HOUR,
      futureValue: ((this.context.scarcity.get(tableId) ?? 0) * usable) / HOUR,
    };
  }
}

/**
 * The free time of one table inside a window, split into gaps too short for
 * a new stay (`fragmented`) and gaps that can still take one (`usable`), in
 * the unit of the input. The fragmentation component (block B19) and the
 * fragmentation KPI (block B21b) both use it.
 */
export function splitGaps(
  intervals: readonly Interval[],
  window: Interval,
  usableLength: number,
): { fragmented: number; usable: number } {
  const busy = intervals
    .map((interval) => ({ from: Math.max(interval.from, window.from), to: Math.min(interval.to, window.to) }))
    .filter((interval) => interval.to > interval.from)
    .sort((a, b) => a.from - b.from || a.to - b.to);
  let fragmented = 0;
  let usable = 0;
  let cursor = window.from;
  const gap = (length: number) => {
    if (length <= 0) return;
    if (length < usableLength) fragmented += length;
    else usable += length;
  };
  for (const interval of busy) {
    gap(interval.from - cursor);
    cursor = Math.max(cursor, interval.to);
  }
  gap(window.to - cursor);
  return { fragmented, usable };
}
