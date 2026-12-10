import {
  type BookingStatus,
  type Floor,
  NO_RESERVATION_TYPE,
  type OperationalDay,
  type Reservation,
  type VisitStatus,
} from '@guestit/contracts';
import { addDays } from '../../lib/i18n';

/**
 * The pure part of the reservation screens (block B17): seats, services,
 * filters, time options and the time-matrix geometry. Nothing here decides a
 * rule — availability and capacity are the server's — it only arranges what
 * the API returned. Every time on screen is the location's wall clock
 * (ADR 0016); positions in the matrix use the UTC instants, so the autumn
 * night shows its repeated hour twice.
 */

export const SLOT_MINUTES = 15;
const MINUTE = 60_000;

// ---- seats ----

export interface SeatInfo {
  id: string;
  kind: 'table' | 'combination';
  label: string;
  seats: number;
  zoneId: string;
  /** The tables it takes: itself, or the members of a combination. */
  tableIds: string[];
}

export function seatIndex(floor: Floor | undefined): Map<string, SeatInfo> {
  const index = new Map<string, SeatInfo>();
  if (!floor) return index;
  for (const table of floor.tables) {
    index.set(table.id, {
      id: table.id,
      kind: 'table',
      label: table.label,
      seats: table.seats,
      zoneId: table.zoneId,
      tableIds: [table.id],
    });
  }
  for (const combination of floor.combinations) {
    index.set(combination.id, {
      id: combination.id,
      kind: 'combination',
      label: combination.name,
      seats: combination.seats,
      zoneId: combination.zoneId,
      tableIds: combination.tableIds,
    });
  }
  return index;
}

/** Tables and combinations a staff member can choose for a party, smallest that fits first. */
export function seatChoices(floor: Floor | undefined, partySize: number): SeatInfo[] {
  if (!floor) return [];
  const active = new Set(floor.tables.filter((t) => !t.archived).map((t) => t.id));
  const zoneOrder = new Map(floor.zones.map((zone) => [zone.id, zone.sortOrder]));
  return [...seatIndex(floor).values()]
    .filter((seat) => seat.seats >= partySize && seat.tableIds.every((id) => active.has(id)))
    .filter((seat) => !floor.combinations.find((c) => c.id === seat.id)?.archived)
    .sort(
      (a, b) =>
        a.seats - b.seats ||
        (a.kind === b.kind ? 0 : a.kind === 'table' ? -1 : 1) ||
        (zoneOrder.get(a.zoneId) ?? 0) - (zoneOrder.get(b.zoneId) ?? 0) ||
        a.label.localeCompare(b.label, undefined, { numeric: true }),
    );
}

// ---- status ----

export const isLive = (r: Pick<Reservation, 'bookingStatus'>) =>
  r.bookingStatus === 'confirmed' || r.bookingStatus === 'request';

/** The visit action that comes next in service (RES-006), or null when the visit is over or the booking is not live. */
export function nextVisit(r: Pick<Reservation, 'bookingStatus' | 'visitStatus'>): VisitStatus | null {
  if (r.bookingStatus !== 'confirmed') return null;
  switch (r.visitStatus) {
    case 'expected':
      return 'arrived';
    case 'arrived':
      return 'seated';
    case 'seated':
      return 'done';
    default:
      return null;
  }
}

/** The arrival falls on the calendar day after its business date: shown as "+1" (acceptance 4). */
export const isNextDay = (r: Pick<Reservation, 'date' | 'businessDate'>) => r.date > r.businessDate;

// ---- services ----

/** The index of the service a reservation's arrival belongs to (the first that holds it), or -1 outside all services. */
export function serviceIndexOf(r: Pick<Reservation, 'startAt'>, day: OperationalDay | undefined): number {
  if (!day) return -1;
  const at = Date.parse(r.startAt);
  return day.services.findIndex((s) => Date.parse(s.startsAt) <= at && at <= Date.parse(s.endsAt));
}

// ---- filters ----

export interface Filters {
  q: string;
  zone: string | null;
  status: BookingStatus | null;
  visit: VisitStatus | null;
  unassigned: boolean;
  /** The service view: the index of the chosen service, -1 for "outside the services", null for the day view. */
  service: number | null;
  /** Block B29: one reservation type (its id), 'none' for the bookings without a type, or null for all. */
  type: string | null;
  /** Block B31: only the reservations with invoice details (FEAT-006 P8). */
  invoice: boolean;
}

export const NO_FILTERS: Filters = {
  q: '',
  zone: null,
  status: null,
  visit: null,
  unassigned: false,
  service: null,
  type: null,
  invoice: false,
};

export function activeFilterCount(filters: Filters): number {
  return [filters.status, filters.visit, filters.unassigned || null, filters.type, filters.invoice || null].filter(
    (v) => v !== null,
  ).length;
}

export function filterReservations(
  rows: readonly Reservation[],
  filters: Filters,
  seats: Map<string, SeatInfo>,
  day: OperationalDay | undefined,
): Reservation[] {
  const q = filters.q.trim().toLowerCase();
  const digits = q.replace(/\D/g, '');
  return rows
    .filter((r) => {
      if (filters.service !== null && serviceIndexOf(r, day) !== filters.service) return false;
      if (filters.zone && r.zoneId !== filters.zone) return false;
      if (filters.status && r.bookingStatus !== filters.status) return false;
      if (filters.visit && (r.visitStatus !== filters.visit || !isLive(r))) return false;
      if (filters.unassigned && (r.seatId !== null || !isLive(r))) return false;
      if (filters.type && (r.reservationTypeId ?? NO_TYPE) !== filters.type) return false;
      if (filters.invoice && !r.hasInvoiceDetails) return false;
      if (q) {
        const seat = r.seatId ? (seats.get(r.seatId)?.label ?? '') : '';
        // Block B31: the invoice name and description are searched too (FEAT-006 P8).
        const text = [
          r.guest?.name,
          r.guest?.email,
          seat,
          r.occasion,
          r.invoiceDetails?.name,
          r.invoiceDetails?.description,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        const phone = (r.guest?.phone ?? '').replace(/\D/g, '');
        if (!text.includes(q) && !(digits.length >= 3 && phone.includes(digits))) return false;
      }
      return true;
    })
    .sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt) || a.id.localeCompare(b.id));
}

/** Live reservations and their guests, for the counts in the header. */
export function totals(rows: readonly Reservation[]) {
  const live = rows.filter(isLive);
  return {
    reservations: live.length,
    guests: live.reduce((sum, r) => sum + r.partySize, 0),
    unassigned: live.filter((r) => r.seatId === null).length,
  };
}

// ---- time options for the editor ----

export interface TimeOption {
  date: string;
  time: string;
  /** On the calendar day after the business date ("+1"). */
  nextDay: boolean;
}

const toMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const toHhmm = (minutes: number) =>
  `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/**
 * Arrival times within the services of a business date, every 15 minutes,
 * with the calendar date of each (a service past midnight continues on the
 * next date). The current value is kept even when it lies outside every
 * service, so editing never moves a reservation by itself.
 */
export function timeOptions(day: OperationalDay | undefined, businessDate: string, current?: TimeOption): TimeOption[] {
  const seen = new Map<string, TimeOption>();
  for (const service of day?.services ?? []) {
    const start = toMinutes(service.startTime);
    let end = toMinutes(service.endTime);
    if (service.crossesMidnight || end < start) end += 24 * 60;
    for (let m = Math.ceil(start / SLOT_MINUTES) * SLOT_MINUTES; m <= end; m += SLOT_MINUTES) {
      const nextDay = m >= 24 * 60;
      const option = { date: nextDay ? addDays(businessDate, 1) : businessDate, time: toHhmm(m), nextDay };
      seen.set(`${option.date} ${option.time}`, option);
    }
  }
  if (current) seen.set(`${current.date} ${current.time}`, current);
  return [...seen.values()].sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
}

export const optionKey = (o: Pick<TimeOption, 'date' | 'time'>) => `${o.date} ${o.time}`;

// ---- the time matrix ----

export interface MatrixWindow {
  /** UTC instants of the first and last column edge. */
  start: number;
  end: number;
  /** Column starts, one per slot step. */
  columns: number[];
  /** FEAT-024 P2: the location's arrival slot step in minutes (prototype `operatorSlotStep`); 15 by default. */
  step: number;
}

/**
 * The matrix spans the services of the business date and every reservation
 * on it, rounded out to whole hours; without services or reservations it
 * shows 12:00–24:00 local time (an hour = 4 columns).
 */
export function matrixWindow(
  day: OperationalDay | undefined,
  rows: readonly Reservation[],
  fallback: { start: number; end: number },
): MatrixWindow {
  const starts: number[] = [];
  const ends: number[] = [];
  for (const s of day?.services ?? []) {
    starts.push(Date.parse(s.startsAt));
    ends.push(Date.parse(s.endsAt) + 2 * 60 * MINUTE);
  }
  for (const r of rows) {
    const at = Date.parse(r.startAt);
    starts.push(at);
    ends.push(at + r.durationMinutes * MINUTE);
  }
  const hour = 60 * MINUTE;
  const start = starts.length ? Math.floor(Math.min(...starts) / hour) * hour : fallback.start;
  const end = ends.length ? Math.ceil(Math.max(...ends) / hour) * hour : fallback.end;
  const step = day?.slotMinutes ?? SLOT_MINUTES;
  const columns: number[] = [];
  for (let at = start; at < end; at += step * MINUTE) columns.push(at);
  return { start, end, columns, step };
}

/** Snaps an instant to the slot grid of the window. */
export function snap(window: MatrixWindow, at: number): number {
  const step = (window.step ?? SLOT_MINUTES) * MINUTE;
  const snapped = window.start + Math.round((at - window.start) / step) * step;
  return Math.min(Math.max(snapped, window.start), window.end - step);
}

/**
 * The wall-clock date and time of an instant in a zone, and — on the autumn
 * night, when that wall-clock time happens twice — which occurrence it is.
 */
export function wallClock(
  at: number,
  timeZone: string,
): { date: string; time: string; occurrence?: 'first' | 'second' } {
  const read = (instant: number) => {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(instant));
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
    return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` };
  };
  const here = read(at);
  const same = (other: { date: string; time: string }) => other.date === here.date && other.time === here.time;
  const hour = 60 * MINUTE;
  if (same(read(at + hour))) return { ...here, occurrence: 'first' };
  if (same(read(at - hour))) return { ...here, occurrence: 'second' };
  return here;
}

/** Lanes for blocks that share no table (the "without table" row): greedy packing, first free lane. */
export function packLanes<T extends { startAt: string; durationMinutes: number }>(items: readonly T[]): T[][] {
  const lanes: { end: number; items: T[] }[] = [];
  for (const item of [...items].sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt))) {
    const start = Date.parse(item.startAt);
    const lane = lanes.find((l) => l.end <= start);
    const end = start + item.durationMinutes * MINUTE;
    if (lane) {
      lane.items.push(item);
      lane.end = end;
    } else {
      lanes.push({ end, items: [item] });
    }
  }
  return lanes.map((l) => l.items);
}

/** The type filter's value for the bookings without a type (the API's `type=none`). */
export const NO_TYPE = NO_RESERVATION_TYPE;

/**
 * Bookings per type on the day or service shown (block B29; FEAT-003 C10):
 * every booking that is not cancelled, counted as the period report counts
 * (register DR-78), keyed by type id and NO_TYPE.
 */
export function typeCounts(
  rows: readonly Pick<Reservation, 'bookingStatus' | 'reservationTypeId'>[],
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const r of rows) {
    if (r.bookingStatus === 'cancelled') continue;
    const key = r.reservationTypeId ?? NO_TYPE;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}
