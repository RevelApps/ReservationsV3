import type { Floor, OperationalDay, Reservation } from '@guestit/contracts';
import { addDays } from '../../lib/i18n';
import { isLive, type SeatInfo, type TimeOption } from './model';

/** The pure rules of the table tiles on a phone (DR-206). Display only: the server decides every change. */

const MINUTE = 60_000;

/** A time inside the services of the day: what a new reservation there starts at, and its instant. */
export interface Moment extends TimeOption {
  instant: number;
}

/**
 * The whole hours inside the services; the drawn floor plan asks for quarters
 * (`step`, DR-208). A day without services can still have bookings (staff may
 * take them): then the times those start at.
 */
export function tileMoments(
  day: OperationalDay | undefined,
  rows: readonly Reservation[] = [],
  step: 15 | 60 = 60,
): Moment[] {
  const found = new Map<number, Moment>();
  for (const service of day?.services ?? []) {
    const [h, m] = service.startTime.split(':').map(Number) as [number, number];
    const from = h * 60 + m;
    const opens = Date.parse(service.startsAt);
    const length = (Date.parse(service.endsAt) - opens) / MINUTE;
    for (let at = Math.ceil(from / step) * step; at < from + length; at += step) {
      const nextDay = at >= 24 * 60;
      const instant = opens + (at - from) * MINUTE;
      found.set(instant, {
        instant,
        date: nextDay ? addDays(day!.businessDate, 1) : day!.businessDate,
        time: `${String(Math.floor(at / 60) % 24).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}`,
        nextDay,
      });
    }
  }
  if (found.size === 0) {
    for (const r of rows) {
      if (!isLive(r)) continue;
      const instant = Date.parse(r.startAt);
      found.set(instant, { instant, date: r.date, time: r.time, nextDay: r.date !== r.businessDate });
    }
  }
  return [...found.values()].sort((a, b) => a.instant - b.instant);
}

/** The hour the tiles must show to see this booking at its table; null = now, or no whole hour falls inside it. */
export function hourOf(moments: readonly Moment[], r: Reservation, now: number | null): string | null {
  const start = Date.parse(r.startAt);
  const during = (at: number) => start <= at && at < start + r.durationMinutes * MINUTE;
  if (now !== null && during(now)) return null;
  return moments.find((m) => during(m.instant))?.time ?? null;
}

export interface TableTile {
  table: Floor['tables'][number];
  /** Who has the table at that moment: at the table, or booked for then. */
  party: Reservation | null;
  /** The next booking after that moment, for "free until". */
  next: Reservation | null;
  block: Floor['blocks'][number] | null;
}

/**
 * Every table of a zone at one moment. A combination occupies each of its
 * tables. `live` is the present: a party that is still at the table keeps it,
 * also past its planned end or before its booked time.
 */
export function tableTiles(
  floor: Floor,
  zoneId: string,
  rows: readonly Reservation[],
  seats: Map<string, SeatInfo>,
  moment: number,
  live: boolean,
): TableTile[] {
  const start = (r: Reservation) => Date.parse(r.startAt);
  const coming = rows
    .filter((r) => isLive(r) && r.seatId && r.visitStatus !== 'done')
    .sort((a, b) => start(a) - start(b));
  return floor.tables
    .filter((table) => table.zoneId === zoneId && !table.archived)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, 'nl', { numeric: true }))
    .map((table) => {
      const own = coming.filter((r) => (seats.get(r.seatId!)?.tableIds ?? [r.seatId!]).includes(table.id));
      const party =
        (live ? own.find((r) => r.visitStatus !== 'expected') : undefined) ??
        own.find((r) => start(r) <= moment && moment < start(r) + r.durationMinutes * MINUTE) ??
        null;
      return {
        table,
        party,
        next: own.find((r) => r !== party && start(r) > moment) ?? null,
        block:
          floor.blocks.find(
            (b) => b.tableId === table.id && Date.parse(b.startsAt) <= moment && moment < Date.parse(b.endsAt),
          ) ?? null,
      };
    });
}
