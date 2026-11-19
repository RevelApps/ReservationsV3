import type { OptimizerWeights, PlanScore } from '@guestit/contracts';
import type { CapacityBooking } from '../constraints/capacity-rules';
import {
  type EngineTable,
  feasibleSet,
  type Occupancy,
  type Seat,
  seatsOf,
  validateSeat,
  type World,
} from '../constraints/constraint-engine';
import { rankSeats } from '../capacity/capacity.service';
import { occupiedTables } from '../floor/floor-rules';
import { type Interval, type PlanItem, PlanState, type ScoringContext } from './scoring';

/**
 * The planner (block B19; OPT-003; ADR 0005; TABLE-OPTIMIZATION-ARCHITECTURE
 * § 2): the best plan it finds for one service **within** the constraint
 * engine's valid solutions. Deterministic — greedy seating followed by local
 * improvement (single moves, then swaps of two reservations), bounded by a
 * fixed number of passes and never by the clock — so the same input and the
 * same `OPTIMIZER_VERSION` give the same plan (acceptance 1). The time budget
 * only aborts (`OptimizerTimeout`); it never changes the answer.
 *
 * Every seat it considers comes from `feasibleSet`/`validateSeat` against a
 * world in which every other planned reservation sits where the plan puts it,
 * so each step keeps the whole plan valid. It never proposes a seat marked
 * "not proposed automatically" (DR-58). Pure: no database, no clock.
 */

/** Change it whenever the scoring or the search changes: a plan names the version it came from. */
export const OPTIMIZER_VERSION = 'b26.1';

const MAX_PASSES = 6;
const EPSILON = 1e-9;
const MINUTE = 60_000;

/** The time budget ran out: no plan (503 OPTIMIZER_UNAVAILABLE); manual assignment keeps working. */
export class OptimizerTimeout extends Error {
  constructor() {
    super('the optimizer exceeded its time budget');
    this.name = 'OptimizerTimeout';
  }
}

export interface PlannerInput {
  /** Every live booking of the surrounding days, the items included at their current seats. */
  world: World;
  items: PlanItem[];
  /** The service's arrival interval. */
  service: { from: Date; to: Date };
  /** The shortest stay a new booking would need; shorter free gaps count as fragmentation. */
  shortestStayMinutes: number;
  weights: OptimizerWeights;
  /** True once the hard time budget is spent. */
  overBudget?: () => boolean;
}

export interface PlannerResult {
  /** The items in planning order (arrival, then reservation id). */
  items: PlanItem[];
  /** The planned seat of each item, null when none is valid. */
  seats: (string | null)[];
  score: PlanScore;
  current: PlanScore;
  firstFit: PlanScore;
  unseated: { reservationId: string; reasons: string[] }[];
}

export function plan(input: PlannerInput): PlannerResult {
  const planner = new Planner(input);
  return planner.run();
}

/**
 * Block B20: a scorer for the planner's items — the score with the given
 * reservations at the given seats (by reservation id), every other item at
 * its current seat. Lets a suggestion state the gain of its own moves, and a
 * lock what it costs the plan. Built once; each call applies its moves to the
 * current arrangement incrementally and reverts them. Pure.
 */
export function scorer(input: PlannerInput): (seats: ReadonlyMap<string, string | null>) => PlanScore {
  return new Planner(input).scorer();
}

class Planner {
  private readonly items: PlanItem[];
  private readonly seats: Map<string, Seat>;
  private readonly excludedSeats: Set<string>;
  private readonly baseOccupancies: Occupancy[];
  private readonly baseBookings: CapacityBooking[];
  private readonly itemBookings: CapacityBooking[];
  private readonly context: ScoringContext;

  constructor(private readonly input: PlannerInput) {
    const { world } = input;
    this.items = [...input.items].sort(
      (a, b) =>
        a.candidate.startsAt.getTime() - b.candidate.startsAt.getTime() ||
        (a.reservationId < b.reservationId ? -1 : a.reservationId > b.reservationId ? 1 : 0),
    );
    const ids = new Set(this.items.map((item) => item.reservationId));
    this.seats = new Map(seatsOf(world).map((seat) => [seat.seatId, seat]));
    const tables = new Map<string, EngineTable>(world.tables.map((table) => [table.id, table]));
    this.excludedSeats = new Set(
      [...this.seats.values()]
        .filter((seat) => seat.tableIds.some((id) => tables.get(id)?.excluded))
        .map((seat) => seat.seatId),
    );
    this.baseOccupancies = world.occupancies.filter((occupancy) => !ids.has(occupancy.reservationId));
    const bookings = world.capacity?.bookings ?? [];
    this.baseBookings = bookings.filter((booking) => !ids.has(booking.id));
    const byId = new Map(bookings.map((booking) => [booking.id, booking]));
    this.itemBookings = this.items.map(
      (item) =>
        byId.get(item.reservationId) ?? {
          id: item.reservationId,
          partySize: item.candidate.partySize,
          startsAt: item.candidate.startsAt,
          endsAt: new Date(item.candidate.startsAt.getTime() + item.candidate.durationMinutes * MINUTE),
          zoneId: item.zoneId,
          seatId: item.currentSeatId,
          serviceKey: null,
          date: item.candidate.date,
          time: item.candidate.time,
        },
    );

    const turnMs = world.turnMinutes * MINUTE;
    const live = world.tables.filter((table) => !table.archived);
    const sameSize = new Map<number, number>();
    for (const table of live) sameSize.set(table.seats, (sameSize.get(table.seats) ?? 0) + 1);
    const fixedByTable = new Map<string, Interval[]>();
    for (const occupancy of this.baseOccupancies) {
      const interval = { from: occupancy.startsAt.getTime(), to: occupancy.endsAt.getTime() + turnMs };
      for (const tableId of occupiedTables(occupancy.seatId, world.combinations)) {
        const list = fixedByTable.get(tableId) ?? [];
        list.push(interval);
        fixedByTable.set(tableId, list);
      }
    }
    this.context = {
      seats: this.seats,
      tables,
      window: {
        from: input.service.from.getTime(),
        to: input.service.to.getTime() + input.shortestStayMinutes * MINUTE,
      },
      turnMs,
      usableMs: input.shortestStayMinutes * MINUTE + turnMs,
      scarcity: new Map(live.map((table) => [table.id, 1 / sameSize.get(table.seats)!])),
      fixedByTable,
      weights: input.weights,
    };
  }

  run(): PlannerResult {
    const current = new PlanState(
      this.context,
      this.items,
      this.items.map((item) => item.currentSeatId),
    );
    const firstFit = current.copy();
    this.seatUnseated(firstFit, (_index, options) => options[0]!);
    const greedy = current.copy();
    this.seatUnseated(greedy, (index, options) => this.bestOf(greedy, index, options, null));
    this.improve(greedy);
    const fromFirstFit = firstFit.copy();
    this.improve(fromFirstFit);
    const best = fromFirstFit.total > greedy.total + EPSILON ? fromFirstFit : greedy;
    return {
      items: this.items,
      seats: [...best.seatOf],
      score: best.score(),
      current: current.score(),
      firstFit: firstFit.score(),
      unseated: this.unseatedOf(best),
    };
  }

  scorer(): (seats: ReadonlyMap<string, string | null>) => PlanScore {
    const state = new PlanState(
      this.context,
      this.items,
      this.items.map((item) => item.currentSeatId),
    );
    const index = new Map(this.items.map((item, at) => [item.reservationId, at]));
    return (seats) => {
      const changed: [number, string | null][] = [];
      for (const [reservationId, seatId] of seats) {
        const at = index.get(reservationId);
        if (at === undefined) continue;
        changed.push([at, state.seatOf[at] ?? null]);
        state.move(at, seatId);
      }
      const score = state.score();
      for (const [at, seatId] of changed.reverse()) state.move(at, seatId);
      return score;
    };
  }

  /** Seats every item without a table, in planning order, with `choose` among the seats it may propose. */
  private seatUnseated(state: PlanState, choose: (index: number, options: string[]) => string): void {
    this.items.forEach((_item, index) => {
      if (state.seatOf[index]) return;
      this.checkBudget();
      const options = this.options(state, index);
      if (options.length > 0) state.move(index, choose(index, options));
    });
  }

  /** Local improvement: move one reservation, then swap two, until a pass changes nothing. */
  private improve(state: PlanState): void {
    const rejected = { score: new Map<number, string>(), valid: new Map<number, string>() };
    for (let pass = 0; pass < MAX_PASSES; pass++) {
      let changed = false;
      this.items.forEach((_item, index) => {
        this.checkBudget();
        const current = state.seatOf[index] ?? null;
        const options = this.options(state, index, current);
        if (options.length === 0) return;
        // A reservation without a table is always seated when it can be; otherwise only a better score moves it.
        const best = this.bestOf(state, index, options, current);
        if (best !== current) {
          state.move(index, best);
          changed = true;
        }
      });
      if (this.swaps(state, rejected)) changed = true;
      if (!changed) return;
    }
  }

  /** The seat with the highest total; `stay` keeps its place unless another is strictly better. */
  private bestOf(state: PlanState, index: number, options: string[], stay: string | null): string {
    let best = stay ?? options[0]!;
    let bestTotal = state.totalWith(index, best);
    for (const seatId of options) {
      if (seatId === best) continue;
      const total = state.totalWith(index, seatId);
      if (total > bestTotal + EPSILON) {
        best = seatId;
        bestTotal = total;
      }
    }
    return best;
  }

  /**
   * Two reservations whose stays overlap trade seats when both fit and the
   * score improves. A trade the score refused is not weighed again while the
   * same two seats hold the same items at their tables (`rejected`, block
   * B26): its effect on the score would be the same. A trade the constraint
   * engine refused is not checked again while, in addition, no item changed
   * zone: table occupancy depends only on who sits at the two seats' tables,
   * zone capacity only on the zones, and the service and arrival limits not
   * on seats at all.
   */
  private swaps(state: PlanState, rejected: { score: Map<number, string>; valid: Map<number, string> }): boolean {
    let changed = false;
    const n = this.items.length;
    for (let i = 0; i < n; i++) {
      this.checkBudget();
      for (let j = i + 1; j < n; j++) {
        const si = state.seatOf[i];
        const sj = state.seatOf[j];
        if (!si || !sj || si === sj) continue;
        const a = state.interval(i);
        const b = state.interval(j);
        if (!(a.from < b.to && b.from < a.to)) continue;
        if (this.excludedSeats.has(si) || this.excludedSeats.has(sj)) continue;
        if (this.items[i]!.candidate.partySize > this.seats.get(sj)!.seats) continue;
        if (this.items[j]!.candidate.partySize > this.seats.get(si)!.seats) continue;
        const key = `${si}|${sj}|${state.versionKey(si)}|${state.versionKey(sj)}`;
        const pair = i * n + j;
        if (rejected.score.get(pair) === key) continue;
        const validKey = `${key}|${state.zoneVersion}`;
        if (rejected.valid.get(pair) === validKey) continue;
        const before = state.total;
        const after = state.totalWithSwap(i, j);
        if (!(after > before + EPSILON)) {
          rejected.score.set(pair, key);
          continue;
        }
        const world = this.worldFor(
          state,
          new Map([
            [i, sj],
            [j, si],
          ]),
        );
        if (
          !validateSeat(world, this.items[i]!.candidate, sj).ok ||
          !validateSeat(world, this.items[j]!.candidate, si).ok
        ) {
          rejected.valid.set(pair, validKey);
          continue;
        }
        state.move(i, sj);
        state.move(j, si);
        changed = true;
      }
    }
    return changed;
  }

  /** The seats item `index` may take now, in the placement rule's order; its current seat stays an option. */
  private options(state: PlanState, index: number, current: string | null = null): string[] {
    const item = this.items[index]!;
    const set = feasibleSet(this.worldFor(state), item.candidate);
    if (set.candidateReasons.length > 0) return [];
    return rankSeats(set.feasible, item.candidate.partySize)
      .filter((seat) => seat.proposable || seat.seatId === current)
      .map((seat) => seat.seatId);
  }

  private unseatedOf(state: PlanState): PlannerResult['unseated'] {
    const unseated: PlannerResult['unseated'] = [];
    this.items.forEach((item, index) => {
      if (state.seatOf[index]) return;
      const set = feasibleSet(this.worldFor(state), item.candidate);
      const reasons =
        set.candidateReasons.length > 0
          ? [...set.candidateReasons]
          : set.feasible.length > 0
            ? ['excluded']
            : [...new Set(set.discarded.flatMap((seat) => seat.reasons))].sort();
      unseated.push({ reservationId: item.reservationId, reasons });
    });
    return unseated;
  }

  /** The world with every item at its planned seat (or at `overrides`); the engine ignores a candidate's own. */
  private worldFor(state: PlanState, overrides = new Map<number, string | null>()): World {
    const occupancies = [...this.baseOccupancies];
    const bookings = [...this.baseBookings];
    this.items.forEach((item, index) => {
      const seatId = overrides.has(index) ? overrides.get(index)! : (state.seatOf[index] ?? null);
      const template = this.itemBookings[index]!;
      bookings.push({ ...template, seatId, zoneId: seatId ? this.seats.get(seatId)!.zoneId : item.zoneId });
      if (seatId) {
        occupancies.push({
          reservationId: item.reservationId,
          seatId,
          startsAt: item.candidate.startsAt,
          endsAt: new Date(item.candidate.startsAt.getTime() + item.candidate.durationMinutes * MINUTE),
        });
      }
    });
    const { world } = this.input;
    return { ...world, occupancies, ...(world.capacity ? { capacity: { ...world.capacity, bookings } } : {}) };
  }

  private checkBudget(): void {
    if (this.input.overBudget?.()) throw new OptimizerTimeout();
  }
}
