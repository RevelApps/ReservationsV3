import type { TodayFigures, TodayOverview } from '@guestit/contracts';
import { isLive, type ReportRow } from './report-rules';

const SLOT = 30 * 60_000;

/**
 * The Today screen's figures of one business date (FEAT-014 item 4,
 * FEAT-017; register DR-144, DR-154): live reservations (confirmed or
 * requested), their guests, the planned occupancy as Reports computes it, and
 * the no-shows. Null when the date has no reservation at all — the screen then
 * hides the comparison (FEAT-014 AC-4).
 */
export function todayFigures(rows: readonly ReportRow[], date: string, occupancy: number | null): TodayFigures | null {
  const ofDay = rows.filter((row) => row.businessDate === date);
  if (ofDay.length === 0) return null;
  const live = ofDay.filter(isLive);
  return {
    reservations: live.length,
    guests: live.reduce((sum, row) => sum + row.partySize, 0),
    occupancy,
    noShows: ofDay.filter((row) => row.bookingStatus === 'no_show').length,
  };
}

/**
 * Guests at the table at every half hour from the first arrival to the last
 * planned departure of the date's live reservations, on the location's wall
 * clock. A reservation counts from its arrival up to (not including) its
 * planned end.
 */
export function guestsByTime(rows: readonly ReportRow[], date: string, timeZone: string): TodayOverview['byTime'] {
  const live = rows.filter((row) => row.businessDate === date && isLive(row));
  if (live.length === 0) return [];
  const starts = live.map((row) => row.startAt.getTime());
  const ends = live.map((row) => row.startAt.getTime() + row.durationMinutes * 60_000);
  const first = Math.floor(Math.min(...starts) / SLOT) * SLOT;
  const last = Math.max(...ends);
  const label = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const out: TodayOverview['byTime'] = [];
  for (let at = first; at < last; at += SLOT) {
    const guests = live.reduce((sum, row, i) => (starts[i]! <= at && at < ends[i]! ? sum + row.partySize : sum), 0);
    out.push({ time: label.format(new Date(at)), guests });
  }
  return out;
}
