/**
 * The time model (block B09; decision T10; ADR 0016). The ONE place that
 * turns a local date and time plus an IANA zone into a UTC instant and back,
 * and detects non-existent (spring) and ambiguous (autumn) local times. Every
 * other module — services, capacity, reservations, reports, the worker — uses
 * these functions; none uses the server's own time zone.
 *
 * Plain dates are `YYYY-MM-DD`, wall-clock times `HH:MM`; calendar arithmetic
 * on plain dates is zone-free. Only the zone database of the runtime (Intl)
 * is used; no server-local time anywhere.
 */

export type LocalDate = string;
export type LocalTime = string;
export type Occurrence = 'first' | 'second';

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const MINUTE = 60_000;
const DAY = 86_400_000;

export function isLocalDate(value: string): boolean {
  const match = DATE.exec(value);
  if (!match) return false;
  const [, y, m, d] = match.map(Number) as [number, number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

export function isLocalTime(value: string): boolean {
  return TIME.test(value);
}

/** Minutes after midnight of a wall-clock time. */
export function minutesOf(time: LocalTime): number {
  const match = TIME.exec(time);
  if (!match) throw new RangeError(`not a HH:MM time: ${time}`);
  return Number(match[1]) * 60 + Number(match[2]);
}

/** HH:MM for minutes after midnight (wrapped into one day). */
export function timeOf(minutes: number): LocalTime {
  const m = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

function dayNumber(date: LocalDate): number {
  if (!isLocalDate(date)) throw new RangeError(`not a YYYY-MM-DD date: ${date}`);
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d) / DAY;
}

function fromDayNumber(days: number): LocalDate {
  return new Date(days * DAY).toISOString().slice(0, 10);
}

export function addDays(date: LocalDate, days: number): LocalDate {
  return fromDayNumber(dayNumber(date) + days);
}

export function daysBetween(from: LocalDate, to: LocalDate): number {
  return dayNumber(to) - dayNumber(from);
}

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export function weekdayOf(date: LocalDate): number {
  const day = new Date(dayNumber(date) * DAY).getUTCDay();
  return day === 0 ? 7 : day;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(zone: string): Intl.DateTimeFormat {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(zone, f);
  }
  return f;
}

export function isTimeZone(zone: string): boolean {
  try {
    formatter(zone);
    return true;
  } catch {
    return false;
  }
}

interface Parts {
  date: LocalDate;
  time: LocalTime;
  /** The wall clock read as if it were UTC, in ms. */
  wallMs: number;
}

function partsAt(instantMs: number, zone: string): Parts {
  const parts = Object.fromEntries(
    formatter(zone)
      .formatToParts(new Date(instantMs))
      .map((p) => [p.type, p.value]),
  );
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  const time = `${parts.hour}:${parts.minute}`;
  const wallMs = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return { date, time, wallMs };
}

/** The zone's offset from UTC at an instant, in minutes (Amsterdam: 60 or 120). */
export function offsetMinutesAt(instant: Date, zone: string): number {
  const ms = Math.floor(instant.getTime() / 1000) * 1000;
  return Math.round((partsAt(ms, zone).wallMs - ms) / MINUTE);
}

export interface LocalDateTime {
  date: LocalDate;
  time: LocalTime;
  /** Offset from UTC in minutes at that instant. */
  offsetMinutes: number;
}

/** The wall clock of an instant in a zone. */
export function toLocal(instant: Date, zone: string): LocalDateTime {
  const parts = partsAt(instant.getTime(), zone);
  return { date: parts.date, time: parts.time, offsetMinutes: offsetMinutesAt(instant, zone) };
}

export interface ResolvedOption {
  occurrence: Occurrence;
  instant: Date;
  offsetMinutes: number;
}

export type Resolution =
  | { kind: 'ok'; instant: Date; offsetMinutes: number }
  | { kind: 'nonexistent' }
  | { kind: 'ambiguous'; options: [ResolvedOption, ResolvedOption] };

/**
 * Every instant at which the zone's wall clock shows this local date and
 * time: none (the spring gap), one, or two (the repeated autumn hour), in
 * time order. Zone transitions are at least days apart, so the offsets a day
 * before and a day after cover every candidate.
 */
export function possibleInstants(date: LocalDate, time: LocalTime, zone: string): Date[] {
  const wallMs = dayNumber(date) * DAY + minutesOf(time) * MINUTE;
  const offsets = new Set([
    offsetMinutesAt(new Date(wallMs - DAY), zone),
    offsetMinutesAt(new Date(wallMs + DAY), zone),
  ]);
  const found = [...offsets]
    .map((offset) => wallMs - offset * MINUTE)
    .filter((candidate) => partsAt(candidate, zone).wallMs === wallMs)
    .sort((a, b) => a - b);
  return [...new Set(found)].map((ms) => new Date(ms));
}

/**
 * A local date and time in a zone, as ADR 0016 demands: a time that does not
 * exist is refused; a time that occurs twice needs the caller's choice of
 * occurrence, and without it both options are returned.
 */
export function resolveLocal(date: LocalDate, time: LocalTime, zone: string, occurrence?: Occurrence): Resolution {
  const instants = possibleInstants(date, time, zone);
  if (instants.length === 0) return { kind: 'nonexistent' };
  if (instants.length === 1) {
    const instant = instants[0]!;
    return { kind: 'ok', instant, offsetMinutes: offsetMinutesAt(instant, zone) };
  }
  const options = instants.slice(0, 2).map((instant, index) => ({
    occurrence: (index === 0 ? 'first' : 'second') as Occurrence,
    instant,
    offsetMinutes: offsetMinutesAt(instant, zone),
  })) as [ResolvedOption, ResolvedOption];
  if (!occurrence) return { kind: 'ambiguous', options };
  const chosen = options.find((option) => option.occurrence === occurrence)!;
  return { kind: 'ok', instant: chosen.instant, offsetMinutes: chosen.offsetMinutes };
}

/**
 * A configured boundary (a service's start or end) on one date, for display
 * and ordering — never for a booking, which goes through resolveLocal. A time
 * in the spring gap becomes the first instant after the gap; a repeated time
 * its first occurrence.
 */
export function boundaryInstant(date: LocalDate, time: LocalTime, zone: string): Date {
  const instants = possibleInstants(date, time, zone);
  if (instants.length > 0) return instants[0]!;
  // In the gap: the wall clock jumps; the same wall time read with the offset before the gap lands after it.
  const wallMs = dayNumber(date) * DAY + minutesOf(time) * MINUTE;
  const before = offsetMinutesAt(new Date(wallMs - DAY), zone);
  return new Date(wallMs - before * MINUTE);
}

/** The local calendar date of an instant in a zone. */
export function localDateAt(instant: Date, zone: string): LocalDate {
  return partsAt(instant.getTime(), zone).date;
}
