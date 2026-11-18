import type { CalibrationBucket, OptimizerKpis } from '@guestit/contracts';
import { daysBetween } from '@guestit/backend';
import { splitGaps } from '../optimizer/scoring';
import { shortestStay, type StaySettings } from '../services/service-rules';
import { classifier, computeLocation, figuresOf, isLive, type LocationSetup, type ReportRow } from './report-rules';

/**
 * Optimizer KPI definitions (block B21b; OPT-010; TABLE-OPTIMIZATION-
 * ARCHITECTURE § 9; register DR-88 c), in one place. Pure.
 *
 *   seat utilization     party ÷ seats of the tables they had, over seated stays with a table
 *   fragmentation        idle table-hours in gaps shorter than the shortest stay plus turn time,
 *                        inside each service (first arrival to last arrival plus the shortest
 *                        stay), over the live tables, per service occurrence with a table
 *   turn efficiency      measured ÷ planned minutes, over stays with seated and left times
 *   rejected demand      online availability requests for open dates that found no time
 *   capacity utilization the report's planned occupancy (DR-88 b)
 *   duration error       mean |predicted − measured| minutes, the prediction recorded before seating
 *   acceptance           applied suggested moves ÷ (applied + ignored)
 *   overrides            staff assignments not on the engine's first choice ÷ staff assignments
 *   capacity unlocked    seats of the table left − seats of the table taken, when positive, per applied move
 *   no-show calibration  per 10 % bucket of the predicted probability (recorded before the arrival):
 *                        mean predicted against the share that became a no-show, over settled bookings
 */

const round = (value: number, places = 4) => Math.round(value * 10 ** places) / 10 ** places;
const ratio = (a: number, b: number) => (b > 0 ? round(a / b) : null);

export interface KpiTable {
  id: string;
  seats: number;
  archived: boolean;
}

export interface KpiSetup extends LocationSetup {
  stay: StaySettings;
  tables: KpiTable[];
}

/**
 * The decision log over the period, counted in the database
 * (optimizer-kpis.service.ts): applied suggested moves (assignments by the
 * optimizer), ignored moves, staff assignments and the ones not on the
 * engine's first choice, and for each applied move that followed an earlier
 * assignment of the same reservation the seats freed (seats before − seats
 * after, when positive).
 */
export interface DecisionCounts {
  applied: number;
  ignored: number;
  staff: number;
  overridden: number;
  unlockedSeats: number;
  unlockMoves: number;
}

/** Stay predictions recorded before seating against the measured stay, summed in the database. */
export interface DurationErrorSum {
  absoluteMinutes: number;
  stays: number;
}

/** No-show predictions recorded before the arrival, per bucket 0–9 (10 % each; 1 falls in 9). */
export interface CalibrationGroup {
  bucket: number;
  predictions: number;
  predictedSum: number;
  /** How many became a no-show. */
  actualSum: number;
}

export interface KpiInput {
  rows: ReportRow[];
  setup: KpiSetup;
  from: string;
  to: string;
  now: Date;
  decisions: DecisionCounts;
  demand: { requests: number; rejected: number };
  durationError: DurationErrorSum;
  calibration: CalibrationGroup[];
  modelVersions: string[];
}

const measuredMinutes = (row: ReportRow): number | null =>
  row.seatedAt && row.leftAt && row.leftAt.getTime() > row.seatedAt.getTime()
    ? Math.round((row.leftAt.getTime() - row.seatedAt.getTime()) / 60_000)
    : null;

const minutesOf = (time: string) => {
  const [h, m] = time.split(':').map(Number) as [number, number];
  return h * 60 + m;
};

export function computeKpis(input: KpiInput): Omit<OptimizerKpis, 'locationId' | 'from' | 'to'> {
  const { rows, setup } = input;
  const seatsOf = new Map(setup.tables.map((table) => [table.id, table.seats]));

  let guests = 0;
  let seats = 0;
  let seatedStays = 0;
  let measured = 0;
  let planned = 0;
  let measuredStays = 0;
  for (const row of rows) {
    if (row.seatedAt && row.tableIds.length > 0) {
      guests += row.partySize;
      seats += row.tableIds.reduce((sum, id) => sum + (seatsOf.get(id) ?? 0), 0);
      seatedStays += 1;
    }
    const minutes = measuredMinutes(row);
    if (minutes !== null) {
      measured += minutes;
      planned += row.durationMinutes;
      measuredStays += 1;
    }
  }

  const fragmentation = fragmentationOf(input);
  const occupancy = figuresOf(computeLocation(rows, setup, input.from, input.to, input.now).acc).occupancy;

  const { applied, ignored, staff, overridden } = input.decisions;
  return {
    seatUtilization: { guests, seats, rate: ratio(guests, seats), stays: seatedStays },
    fragmentation,
    turnEfficiency: {
      measuredMinutes: measured,
      plannedMinutes: planned,
      ratio: ratio(measured, planned),
      stays: measuredStays,
    },
    rejectedDemand: {
      count: input.demand.rejected,
      of: input.demand.requests,
      rate: ratio(input.demand.rejected, input.demand.requests),
    },
    capacityUtilization: occupancy,
    durationError: {
      meanAbsoluteMinutes: input.durationError.stays
        ? round(input.durationError.absoluteMinutes / input.durationError.stays, 1)
        : null,
      stays: input.durationError.stays,
    },
    acceptance: { count: applied, of: applied + ignored, rate: ratio(applied, applied + ignored) },
    overrides: { count: overridden, of: staff, rate: ratio(overridden, staff) },
    capacityUnlocked: { seats: input.decisions.unlockedSeats, moves: input.decisions.unlockMoves },
    noShowCalibration: {
      predictions: input.calibration.reduce((sum, group) => sum + group.predictions, 0),
      buckets: calibrate(input.calibration),
    },
    modelVersions: [...new Set(input.modelVersions)].sort(),
  };
}

/** Ten buckets of 10 %; the last includes 1. Empty buckets have no figures. */
export function calibrate(groups: CalibrationGroup[]): CalibrationBucket[] {
  return Array.from({ length: 10 }, (_, i) => {
    const group = groups.find((g) => g.bucket === i);
    const n = group?.predictions ?? 0;
    return {
      from: i / 10,
      to: (i + 1) / 10,
      predictions: n,
      predicted: n ? round(group!.predictedSum / n) : null,
      actual: n ? round(group!.actualSum / n) : null,
    };
  });
}

/**
 * Fragmentation per service occurrence, in the local minutes of its service
 * day (a clock change inside a service is not corrected for: a KPI, not a
 * plan). Only occurrences where a live reservation had a table count.
 */
function fragmentationOf(input: KpiInput): OptimizerKpis['fragmentation'] {
  const { setup } = input;
  const live = setup.tables.filter((table) => !table.archived);
  const largest = Math.max(2, ...live.map((table) => table.seats));
  const occurrences = new Map<
    string,
    { serviceDay: string; from: number; to: number; byTable: Map<string, { from: number; to: number }[]> }
  >();
  const classify = classifier(setup);
  for (const row of input.rows) {
    if (!isLive(row) || row.tableIds.length === 0) continue;
    const hit = classify(row);
    if (!hit || hit.day.closed) continue;
    const key = `${hit.day.serviceDay}|${hit.day.service.id}`;
    const occurrence = occurrences.get(key) ?? {
      serviceDay: hit.day.serviceDay,
      from: hit.day.from,
      to: hit.day.to,
      byTable: new Map(),
    };
    const start = daysBetween(hit.day.serviceDay, row.localDate) * 1440 + minutesOf(row.localTime);
    const interval = { from: start, to: start + row.durationMinutes + setup.stay.turnMinutes };
    for (const table of row.tableIds) {
      const list = occurrence.byTable.get(table) ?? [];
      list.push(interval);
      occurrence.byTable.set(table, list);
    }
    occurrences.set(key, occurrence);
  }
  let hours = 0;
  for (const occurrence of occurrences.values()) {
    const startTime = `${String(Math.floor(occurrence.from / 60) % 24).padStart(2, '0')}:${String(occurrence.from % 60).padStart(2, '0')}`;
    const shortest = shortestStay(setup.stay, largest, occurrence.serviceDay, startTime);
    const window = { from: occurrence.from, to: occurrence.to + shortest };
    for (const table of live) {
      hours +=
        splitGaps(occurrence.byTable.get(table.id) ?? [], window, shortest + setup.stay.turnMinutes).fragmented / 60;
    }
  }
  return {
    hours: round(hours, 2),
    services: occurrences.size,
    perService: occurrences.size ? round(hours / occurrences.size, 2) : null,
  };
}
