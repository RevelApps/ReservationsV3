import type { Floor, Reservation } from '@guestit/contracts';
import { isLive, type SeatInfo } from '../reservations/model';
import { tableStates, type TableState } from './model';

/**
 * What a table shows on the drawn floor plan at a chosen time (FEAT-041;
 * register DR-208). The tiles keep DR-206: whoever has the table at that
 * moment. The plan differs on one point, because there a person picks the time
 * to pick a booking up: with bookings at 15:00 and 17:00 on one table, any time
 * after 16:00 must give the guest of 17:00, not the one who is about to leave.
 *
 * So the next booking takes the place of the party at the table when it starts
 * within the hour and its start is nearer than the start of that party. Who is
 * still there stays visible, with the time they leave. "Now" never does this:
 * there the plan shows who is at the table.
 */
export interface PlanState extends TableState {
  /** The booking the table shows, and the one a person picks up there. */
  shown: Reservation | null;
  /** Still at the table (or booked) at this moment, while the next booking is shown; null otherwise. */
  leaving: Reservation | null;
}

/** The next booking never shows earlier than this before it starts. */
export const SHOWS_AHEAD_MINUTES = 60;

const MINUTE = 60_000;
const start = (r: Reservation) => Date.parse(r.startAt);

export function planState(state: TableState, moment: number, live: boolean): PlanState {
  const party = state.current ?? state.expected;
  const { next } = state;
  const ahead = next ? start(next) - moment : 0;
  const takesOver =
    !live &&
    party !== null &&
    next !== null &&
    ahead > 0 &&
    ahead < SHOWS_AHEAD_MINUTES * MINUTE &&
    ahead < moment - start(party);
  return { ...state, shown: takesOver ? next : party, leaving: takesOver ? party : null };
}

/** Live bookings that have no table yet, earliest first. */
export function withoutTable(rows: readonly Reservation[]): Reservation[] {
  return rows.filter((r) => isLive(r) && !r.seatId && r.visitStatus !== 'done').sort((a, b) => start(a) - start(b));
}

/** Every live table of the location, whatever its zone: one drawing may show several zones. */
export function planStates(
  floor: Floor | undefined,
  rows: readonly Reservation[],
  seats: Map<string, SeatInfo>,
  moment: number,
  live: boolean,
): Map<string, PlanState> {
  const states = new Map<string, PlanState>();
  for (const zoneId of new Set(floor?.tables.map((table) => table.zoneId))) {
    for (const state of tableStates(floor, zoneId, rows, seats, moment, live)) {
      states.set(state.table.id, planState(state, moment, live));
    }
  }
  return states;
}
