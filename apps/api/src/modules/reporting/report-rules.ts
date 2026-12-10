import type { DayReport, Occupancy, Rate, ReportFigures, ServiceReport } from '@guestit/contracts';
import { addDays, daysBetween, weekdayOf } from '@guestit/backend';
import {
  type Classification,
  type DateException,
  serviceAt,
  servicesOfDay,
  type WeekService,
} from '../services/service-rules';

/**
 * Report definitions (block B21a; REP-001..004; register DR-88 b) — the
 * prototype's *RAPPORTAGE — definities*, in one place. Pure: the same rows
 * give the same figures.
 *
 *   counted      every reservation with a business date in the period
 *   settled      arrival time passed (only these count for the no-show rate)
 *   arrived      visit arrived, seated or done
 *   live         booking confirmed or request (cancelled and no-show never count for occupancy)
 *   occupancy    planned seat-hours of live reservations ÷ seats × (service span + default stay)
 *   turns        reservations with a table ÷ tables used, averaged over services with tables
 *   repeat       guests with a profile who arrived more than once ÷ guests with a profile
 */

export interface ReportRow {
  businessDate: string;
  /** Wall-clock arrival in the location's zone. */
  localDate: string;
  localTime: string;
  startAt: Date;
  partySize: number;
  durationMinutes: number;
  bookingStatus: string;
  visitStatus: string;
  seatedAt: Date | null;
  leftAt: Date | null;
  source: string;
  guestId: string | null;
  /** The tables of the active assignment (a combination's tables); empty without one. */
  tableIds: string[];
}

export interface LocationSetup {
  services: WeekService[];
  exceptions: DateException[];
  /** Seats of the location's tables (the floor as it is now). */
  seats: number;
  defaultStayMinutes: number;
}

/** Raw sums, so locations can be added up before rates are taken. */
export interface Accumulator {
  booked: number;
  arrived: number;
  guests: number;
  settled: number;
  noShows: number;
  cancellations: number;
  measuredMinutes: number;
  measuredVisits: number;
  plannedMinutes: number;
  plannedSeatHours: number;
  availableSeatHours: number;
  turnSum: number;
  turnServices: number;
  withoutTable: number;
  /** Arrivals per guest profile. */
  visits: Map<string, number>;
}

const ARRIVED = new Set(['arrived', 'seated', 'done']);
const LIVE = new Set(['confirmed', 'request']);
export const isArrived = (row: ReportRow) => ARRIVED.has(row.visitStatus);
export const isLive = (row: ReportRow) => LIVE.has(row.bookingStatus);
const round = (value: number, places = 4) => Math.round(value * 10 ** places) / 10 ** places;
const seatHours = (row: ReportRow) => (row.partySize * row.durationMinutes) / 60;

export function emptyAccumulator(): Accumulator {
  return {
    booked: 0,
    arrived: 0,
    guests: 0,
    settled: 0,
    noShows: 0,
    cancellations: 0,
    measuredMinutes: 0,
    measuredVisits: 0,
    plannedMinutes: 0,
    plannedSeatHours: 0,
    availableSeatHours: 0,
    turnSum: 0,
    turnServices: 0,
    withoutTable: 0,
    visits: new Map(),
  };
}

export function merge(parts: readonly Accumulator[]): Accumulator {
  const total = emptyAccumulator();
  for (const part of parts) {
    for (const key of Object.keys(total) as (keyof Accumulator)[]) {
      if (key === 'visits') continue;
      (total[key] as number) += part[key] as number;
    }
    for (const [guest, n] of part.visits) total.visits.set(guest, (total.visits.get(guest) ?? 0) + n);
  }
  return total;
}

const rate = (count: number, of: number): Rate => ({ count, of, rate: of > 0 ? round(count / of) : null });
const occupancy = (planned: number, available: number): Occupancy => ({
  plannedSeatHours: round(planned, 2),
  availableSeatHours: round(available, 2),
  rate: available > 0 ? round(planned / available) : null,
});

export function figuresOf(acc: Accumulator): ReportFigures {
  const profiles = acc.visits.size;
  const returning = [...acc.visits.values()].filter((n) => n > 1).length;
  const measured = acc.measuredVisits > 0;
  return {
    booked: acc.booked,
    arrived: acc.arrived,
    guests: acc.guests,
    noShows: rate(acc.noShows, acc.settled),
    cancellations: rate(acc.cancellations, acc.booked),
    averagePartySize: acc.arrived > 0 ? round(acc.guests / acc.arrived, 2) : null,
    stay: {
      minutes: measured
        ? Math.round(acc.measuredMinutes / acc.measuredVisits)
        : acc.arrived > 0
          ? Math.round(acc.plannedMinutes / acc.arrived)
          : null,
      source: measured ? 'measured' : acc.arrived > 0 ? 'planned' : null,
      measuredVisits: acc.measuredVisits,
    },
    occupancy: occupancy(acc.plannedSeatHours, acc.availableSeatHours),
    turns: {
      value: acc.turnServices > 0 ? round(acc.turnSum / acc.turnServices, 2) : null,
      services: acc.turnServices,
    },
    repeat: rate(returning, profiles),
    withoutTable: acc.withoutTable,
  };
}

export interface LocationComputation {
  acc: Accumulator;
  days: DayReport[];
  guestsPerWeekday: number[];
  arrivals: { time: string; guests: number }[];
  sources: { source: string; reservations: number; guests: number }[];
  /** FEAT-024 P12: the party sizes of the settled no-shows (the prototype's "no-show guests"). */
  noShowGuests: number;
}

/** Everything of one location over business dates `from`–`to`; `now` decides which arrivals are settled. */
export function computeLocation(
  rows: readonly ReportRow[],
  setup: LocationSetup,
  from: string,
  to: string,
  now: Date,
): LocationComputation {
  const classify = classifier(setup);
  const acc = emptyAccumulator();
  const weekday = [0, 0, 0, 0, 0, 0, 0];
  const slots = new Map<number, number>();
  const sources = new Map<string, { reservations: number; guests: number }>();
  let noShowGuests = 0;
  interface ServiceCell {
    report: ServiceReport;
    planned: number;
    tables: Set<string>;
    withTable: number;
  }
  interface DayCell {
    report: DayReport;
    planned: number;
    services: Map<string, ServiceCell>;
  }
  const days = new Map<string, DayCell>();
  const span = daysBetween(from, to);
  for (let i = 0; i <= span; i += 1) {
    const date = addDays(from, i);
    const services = new Map<string, ServiceCell>();
    let available = 0;
    for (const day of servicesOfDay(date, setup.services, setup.exceptions)) {
      const hours = day.closed ? 0 : (setup.seats * (day.to - day.from + setup.defaultStayMinutes)) / 60;
      available += hours;
      services.set(day.service.id, {
        report: {
          serviceId: day.service.id,
          name: day.service.name,
          reservations: 0,
          guests: 0,
          occupancy: occupancy(0, hours),
          turns: null,
        },
        planned: 0,
        tables: new Set(),
        withTable: 0,
      });
    }
    acc.availableSeatHours += available;
    days.set(date, {
      report: {
        date,
        booked: 0,
        expectedGuests: 0,
        guests: 0,
        noShows: 0,
        cancellations: 0,
        occupancy: occupancy(0, available),
        services: [],
      },
      planned: 0,
      services,
    });
  }

  for (const row of rows) {
    const day = days.get(row.businessDate);
    acc.booked += 1;
    if (day) day.report.booked += 1;
    if (row.bookingStatus === 'cancelled') {
      acc.cancellations += 1;
      if (day) day.report.cancellations += 1;
    }
    if (row.startAt.getTime() <= now.getTime()) {
      acc.settled += 1;
      if (row.bookingStatus === 'no_show') {
        acc.noShows += 1;
        noShowGuests += row.partySize;
        if (day) day.report.noShows += 1;
      }
    }
    if (isArrived(row)) {
      acc.arrived += 1;
      acc.guests += row.partySize;
      acc.plannedMinutes += row.durationMinutes;
      if (day) day.report.guests += row.partySize;
      if (row.seatedAt && row.leftAt && row.leftAt.getTime() > row.seatedAt.getTime()) {
        acc.measuredMinutes += (row.leftAt.getTime() - row.seatedAt.getTime()) / 60_000;
        acc.measuredVisits += 1;
      }
      if (row.guestId) acc.visits.set(row.guestId, (acc.visits.get(row.guestId) ?? 0) + 1);
      const source = sources.get(row.source) ?? { reservations: 0, guests: 0 };
      sources.set(row.source, { reservations: source.reservations + 1, guests: source.guests + row.partySize });
    }
    if (!isLive(row)) continue;
    acc.plannedSeatHours += seatHours(row);
    if (row.tableIds.length === 0) acc.withoutTable += 1;
    weekday[weekdayOf(row.businessDate) - 1]! += row.partySize;
    const [h, m] = row.localTime.split(':').map(Number) as [number, number];
    const slot = Math.floor((h * 60 + m) / 30) * 30;
    slots.set(slot, (slots.get(slot) ?? 0) + row.partySize);
    if (!day) continue;
    day.report.expectedGuests += row.partySize;
    day.planned += seatHours(row);
    const hit = classify(row);
    const cell = hit ? day.services.get(hit.day.service.id) : undefined;
    if (!cell) continue;
    cell.report.reservations += 1;
    cell.report.guests += row.partySize;
    cell.planned += seatHours(row);
    if (row.tableIds.length > 0) {
      cell.withTable += 1;
      for (const table of row.tableIds) cell.tables.add(table);
    }
  }

  const reports: DayReport[] = [];
  for (const day of days.values()) {
    day.report.occupancy = occupancy(day.planned, day.report.occupancy.availableSeatHours);
    for (const cell of day.services.values()) {
      cell.report.occupancy = occupancy(cell.planned, cell.report.occupancy.availableSeatHours);
      if (cell.tables.size > 0) {
        cell.report.turns = round(cell.withTable / cell.tables.size, 2);
        acc.turnSum += cell.withTable / cell.tables.size;
        acc.turnServices += 1;
      }
      day.report.services.push(cell.report);
    }
    reports.push(day.report);
  }
  return {
    acc,
    days: reports,
    guestsPerWeekday: weekday,
    arrivals: [...slots.entries()]
      .sort(([a], [b]) => a - b)
      .map(([minute, guests]) => ({
        time: `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`,
        guests,
      })),
    sources: [...sources.entries()]
      .sort(([a, x], [b, y]) => y.reservations - x.reservations || (a < b ? -1 : 1))
      .map(([source, counts]) => ({ source, ...counts })),
    noShowGuests,
  };
}

/**
 * The service of a reservation: its arrival classified on its own business
 * date, null outside every service (DR-88 interpretation 4). Memoised per
 * date and time — a year has about 3,650 distinct arrivals for 54,750
 * reservations (block B21b; also used by predictions and the KPIs).
 */
export function classifier(
  setup: Pick<LocationSetup, 'services' | 'exceptions'>,
): (row: { businessDate: string; localDate: string; localTime: string }) => Classification | null {
  const memo = new Map<string, Classification | null>();
  return (row) => {
    const key = `${row.businessDate}|${row.localDate}|${row.localTime}`;
    let hit = memo.get(key);
    if (hit === undefined) {
      const found = serviceAt(row.localDate, row.localTime, setup.services, setup.exceptions);
      hit = found && found.businessDate === row.businessDate ? found : null;
      memo.set(key, hit);
    }
    return hit;
  };
}
