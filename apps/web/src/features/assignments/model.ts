import type { Floor, Reservation } from '@guestit/contracts';
import { addDays } from '../../lib/i18n';
import { isLive, type SeatInfo } from '../reservations/model';

/**
 * The table assignment workflow's pure rules (block B18; register DR-71):
 * the work list's periods and sorting (prototype twLijst) and the floor
 * overview's state per table (prototype SCR.floor / tableState). Display
 * only: every change still goes to the server, which decides.
 */

export type Period = 'today' | 'tomorrow' | 'week';
export const PERIODS: readonly Period[] = ['today', 'tomorrow', 'week'];

/** The business dates of a period, from the location's today. The next 7 days include today. */
export function periodRange(period: Period, today: string): { from: string; to: string } {
  if (period === 'tomorrow') return { from: addDays(today, 1), to: addDays(today, 1) };
  if (period === 'week') return { from: today, to: addDays(today, 6) };
  return { from: today, to: today };
}

export type WorkSort = 'arrival' | 'zone' | 'party';
export const WORK_SORTS: readonly WorkSort[] = ['arrival', 'zone', 'party'];

/** The prototype shows at most 100 rows and says how many there are (KNOWN-LIMITATIONS, performance). */
export const WORK_LIST_MAX = 100;

export function sortWorkList(
  rows: readonly Reservation[],
  sort: WorkSort,
  zoneName: (zoneId: string) => string,
  locale: string,
): Reservation[] {
  const start = (r: Reservation) => Date.parse(r.startAt);
  return [...rows].sort((x, y) =>
    sort === 'zone'
      ? zoneName(x.zoneId).localeCompare(zoneName(y.zoneId), locale) || start(x) - start(y)
      : sort === 'party'
        ? y.partySize - x.partySize || start(x) - start(y)
        : start(x) - start(y),
  );
}

/** Minutes before the next booking at which the floor overview warns "in N min". */
export const SOON_MINUTES = 45;

export interface TableState {
  table: Floor['tables'][number];
  /** The party at the table now: arrived or seated, not yet left. */
  current: Reservation | null;
  /** Booked for this moment but not marked as arrived yet: the table is taken, not free (DR-206). */
  expected: Reservation | null;
  /** DR-191 (T): the table block in force now, if any (a block on a combination is not a table block). */
  block: Floor['blocks'][number] | null;
  /** The next booking still to arrive, starting after now. */
  next: Reservation | null;
  /** Whole minutes until `next` starts. */
  minutesToNext: number | null;
}

/**
 * The state of every active table of a zone at the moment `now`: which
 * party sits there (a combination occupies each of its tables) and which
 * booking comes next. Only live bookings count; a
 * request holds its table too, as in the planner. `live` is the present: a
 * party at the table keeps it past its planned end; at another hour it does not.
 */
export function tableStates(
  floor: Floor | undefined,
  zoneId: string,
  rows: readonly Reservation[],
  seats: Map<string, SeatInfo>,
  now: number,
  live = true,
): TableState[] {
  if (!floor) return [];
  const tables = floor.tables
    .filter((table) => table.zoneId === zoneId && !table.archived)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, 'nl', { numeric: true }));
  const byTable = new Map<string, Reservation[]>();
  for (const r of rows) {
    if (!isLive(r) || !r.seatId) continue;
    for (const tableId of seats.get(r.seatId)?.tableIds ?? []) {
      byTable.set(tableId, [...(byTable.get(tableId) ?? []), r]);
    }
  }
  return tables.map((table) => {
    const own = (byTable.get(table.id) ?? []).sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
    const during = (r: Reservation) =>
      Date.parse(r.startAt) <= now && now < Date.parse(r.startAt) + r.durationMinutes * 60_000;
    const current =
      own.find((r) => (r.visitStatus === 'arrived' || r.visitStatus === 'seated') && (live || during(r))) ?? null;
    const expected = current ? null : (own.find((r) => r.visitStatus === 'expected' && during(r)) ?? null);
    const next =
      own.find(
        (r) =>
          r !== current &&
          r !== expected &&
          r.visitStatus === 'expected' &&
          Date.parse(r.startAt) + r.durationMinutes * 60_000 > now,
      ) ?? null;
    const minutesToNext = next ? Math.round((Date.parse(next.startAt) - now) / 60_000) : null;
    const block =
      floor.blocks.find((b) => b.tableId === table.id && Date.parse(b.startsAt) <= now && now < Date.parse(b.endsAt)) ??
      null;
    return { table, current, expected, next, minutesToNext, block };
  });
}
