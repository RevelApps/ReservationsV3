import type { Floor, Reservation } from '@guestit/contracts';
import { isLive, type SeatInfo } from './model';

/** What happens when a booking is dropped on a table. A hint for the screen: the server checks again. */
export type Fit =
  | { kind: 'own' }
  | { kind: 'free' }
  /** DR-207, DR-210: too small for the party; every table is shown with this one on. */
  | { kind: 'small'; count: number }
  | { kind: 'swap'; other: Reservation }
  | { kind: 'no'; why: 'max' | 'min'; count: number }
  | { kind: 'no'; why: 'taken' | 'blocked' };

export interface FitInput {
  rows: readonly Reservation[];
  floor: Floor;
  seats: Map<string, SeatInfo>;
  /** The turn time the server keeps after a stay. */
  turnMinutes: number;
  /** DR-210: this person may choose a table, so also one that is too small or too large for the party. */
  flexible?: boolean;
}

const MINUTE = 60_000;
/** Whether staff may pick this booking up: still coming or at the table, and its table not locked. */
export const canBeMoved = (r: Reservation) => isLive(r) && r.visitStatus !== 'done' && !r.assignment?.locked;

const holds = (r: Reservation, tables: readonly string[], seats: Map<string, SeatInfo>) =>
  r.seatId !== null && (seats.get(r.seatId)?.tableIds ?? [r.seatId]).some((id) => tables.includes(id));

export function fitOn(r: Reservation, tableId: string, { rows, floor, seats, turnMinutes, flexible }: FitInput): Fit {
  const own = r.seatId ? seats.get(r.seatId) : undefined;
  if (own?.tableIds.includes(tableId)) return { kind: 'own' };
  const table = floor.tables.find((x) => x.id === tableId);
  if (!table) return { kind: 'no', why: 'blocked' };

  const span = (x: Reservation): [number, number] => {
    const start = Date.parse(x.startAt);
    return [start, start + (x.durationMinutes + turnMinutes) * MINUTE];
  };
  const overlaps = (a: Reservation, b: Reservation) => span(a)[0] < span(b)[1] && span(b)[0] < span(a)[1];
  const clashes = (x: Reservation, tables: readonly string[], without: readonly string[]) =>
    rows.filter(
      (y) =>
        y.id !== x.id &&
        !without.includes(y.id) &&
        isLive(y) &&
        y.visitStatus !== 'done' &&
        holds(y, tables, seats) &&
        overlaps(x, y),
    );
  const blocked = (x: Reservation, tables: readonly string[]) =>
    floor.blocks.some(
      (b) => tables.includes(b.tableId) && Date.parse(b.startsAt) < span(x)[1] && span(x)[0] < Date.parse(b.endsAt),
    );
  /** The size of a table or a combination, as the server checks it. */
  const size = (seatId: string) =>
    floor.tables.find((x) => x.id === seatId) ?? floor.combinations.find((x) => x.id === seatId);
  const sizeProblem = (x: Reservation, seatId: string): Fit | null => {
    const s = size(seatId);
    if (!s) return null;
    if (x.partySize > s.seats) return { kind: 'no', why: 'max', count: s.seats };
    if (x.partySize < s.minParty) return { kind: 'no', why: 'min', count: s.minParty };
    return null;
  };

  const found = clashes(r, [tableId], []);
  if (found.length === 0 && flexible) {
    const size = sizeProblem(r, tableId);
    if (blocked(r, [tableId])) return { kind: 'no', why: 'blocked' };
    return size?.kind === 'no' && size.why === 'max' ? { kind: 'small', count: size.count } : { kind: 'free' };
  }
  if (found.length === 0) {
    return sizeProblem(r, tableId) ?? (blocked(r, [tableId]) ? { kind: 'no', why: 'blocked' } : { kind: 'free' });
  }
  const other = found[0]!;
  // A swap gives each the other's whole seat (a table or a combination), at its own time.
  const theirs = other.seatId ? (seats.get(other.seatId)?.tableIds ?? [tableId]) : [];
  if (
    found.length === 1 &&
    r.seatId &&
    own &&
    other.seatId &&
    canBeMoved(other) &&
    !sizeProblem(r, other.seatId) &&
    !sizeProblem(other, r.seatId) &&
    clashes(r, theirs, [other.id]).length === 0 &&
    clashes(other, own.tableIds, [r.id]).length === 0 &&
    !blocked(r, theirs) &&
    !blocked(other, own.tableIds)
  ) {
    return { kind: 'swap', other };
  }
  return (flexible ? null : sizeProblem(r, tableId)) ?? { kind: 'no', why: 'taken' };
}
