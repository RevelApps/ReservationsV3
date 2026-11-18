import {
  type DemandSlot,
  type PartyBand,
  PREDICTION_MODEL_VERSION,
  type PredictionSource,
  type ReservationPrediction,
} from '@guestit/contracts';
import { addDays, weekdayOf } from '@guestit/backend';
import { classifier, computeLocation, figuresOf, type LocationSetup, type ReportRow } from '../reporting/report-rules';

/**
 * Prediction baselines (block B21b; PRED-001..004; TABLE-OPTIMIZATION-
 * ARCHITECTURE § 3; registers DR-88 c, DR-89). Pure: the same history gives
 * the same baselines. Advisory only — nothing here changes a booking.
 *
 *   stay          median measured stay (seated → left) per service and party
 *                 band over the last 90 business dates, from 20 stays;
 *                 otherwise the duration the booking was given (default)
 *   no-show       the location's no-show rate over the last 90 business dates
 *                 (the report's definition: no-shows ÷ settled bookings)
 *   cancellation  the location's cancellation rate over the same dates
 *                 (cancellations ÷ all bookings)
 *   demand        mean guests of the bookings not cancelled per weekday and
 *                 30-minute arrival slot over the last 8 weeks
 */

export const MODEL_VERSION = PREDICTION_MODEL_VERSION;
export const HISTORY_DAYS = 90;
export const DEMAND_WEEKS = 8;
export const MIN_STAYS = 20;

export function bandOf(partySize: number): PartyBand {
  if (partySize <= 2) return '1-2';
  if (partySize <= 4) return '3-4';
  if (partySize <= 6) return '5-6';
  return '7+';
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

export interface DurationBaseline {
  serviceId: string;
  name: string;
  band: PartyBand;
  minutes: number;
  samples: number;
}

export interface Baselines {
  historyFrom: string;
  historyTo: string;
  /** Per `${serviceId}|${band}`, only with at least MIN_STAYS stays. */
  durations: Map<string, DurationBaseline>;
  noShow: { rate: number | null; settled: number };
  cancellation: { rate: number | null; booked: number };
  /** Mean guests per `${weekday}|${minute of the slot}`. */
  demand: Map<string, number>;
}

/** The history window for a business date `today`: the 90 business dates before it. */
export function historyWindow(today: string): { from: string; to: string } {
  return { from: addDays(today, -HISTORY_DAYS), to: addDays(today, -1) };
}

const measured = (row: ReportRow): number | null =>
  row.seatedAt && row.leftAt && row.leftAt.getTime() > row.seatedAt.getTime()
    ? (row.leftAt.getTime() - row.seatedAt.getTime()) / 60_000
    : null;

/** The service a reservation belongs to: its arrival classified on its own business date. */
export function serviceOf(
  setup: Pick<LocationSetup, 'services' | 'exceptions'>,
  row: { businessDate: string; localDate: string; localTime: string },
): { id: string; name: string } | null {
  const hit = classifier(setup)(row);
  return hit ? { id: hit.day.service.id, name: hit.day.service.name } : null;
}

/** Baselines from the history rows (business dates within `historyWindow(today)`). */
export function buildBaselines(history: ReportRow[], setup: LocationSetup, today: string, now: Date): Baselines {
  const { from, to } = historyWindow(today);
  const rows = history.filter((row) => row.businessDate >= from && row.businessDate <= to);
  const stays = new Map<string, { serviceId: string; name: string; band: PartyBand; minutes: number[] }>();
  const classify = classifier(setup);
  for (const row of rows) {
    const minutes = measured(row);
    if (minutes === null) continue;
    const hit = classify(row);
    if (!hit) continue;
    const service = { id: hit.day.service.id, name: hit.day.service.name };
    const band = bandOf(row.partySize);
    const key = `${service.id}|${band}`;
    const entry = stays.get(key) ?? { serviceId: service.id, name: service.name, band, minutes: [] };
    entry.minutes.push(minutes);
    stays.set(key, entry);
  }
  const durations = new Map<string, DurationBaseline>();
  for (const [key, entry] of stays) {
    if (entry.minutes.length < MIN_STAYS) continue;
    durations.set(key, {
      serviceId: entry.serviceId,
      name: entry.name,
      band: entry.band,
      minutes: Math.round(median(entry.minutes)!),
      samples: entry.minutes.length,
    });
  }
  // The rates use the report's own definitions (DR-88 b), so a report and a prediction agree.
  const figures = figuresOf(computeLocation(rows, setup, from, to, now).acc);
  const demandFrom = addDays(today, -DEMAND_WEEKS * 7);
  const guests = new Map<string, number>();
  for (const row of rows) {
    if (row.businessDate < demandFrom || row.bookingStatus === 'cancelled') continue;
    const [h, m] = row.localTime.split(':').map(Number) as [number, number];
    const key = `${weekdayOf(row.businessDate)}|${Math.floor((h * 60 + m) / 30) * 30}`;
    guests.set(key, (guests.get(key) ?? 0) + row.partySize);
  }
  const demand = new Map([...guests].map(([key, sum]) => [key, Math.round((sum / DEMAND_WEEKS) * 10) / 10]));
  return {
    historyFrom: from,
    historyTo: to,
    durations,
    noShow: { rate: figures.noShows.rate, settled: figures.noShows.of },
    cancellation: { rate: figures.cancellations.rate, booked: figures.cancellations.of },
    demand,
  };
}

/** No history at all: everything falls back to the configured duration (acceptance 3). */
export function emptyBaselines(today: string): Baselines {
  const { from, to } = historyWindow(today);
  return {
    historyFrom: from,
    historyTo: to,
    durations: new Map(),
    noShow: { rate: null, settled: 0 },
    cancellation: { rate: null, booked: 0 },
    demand: new Map(),
  };
}

export interface PredictionInput {
  reservationId: string;
  partySize: number;
  serviceId: string | null;
  /** The duration the booking has (from the stay rules or staff). */
  plannedMinutes: number;
}

/** The advisory prediction for one reservation (PRED-001, PRED-003, PRED-004). */
export function predictReservation(baselines: Baselines, input: PredictionInput): ReservationPrediction {
  const stay = input.serviceId ? baselines.durations.get(`${input.serviceId}|${bandOf(input.partySize)}`) : undefined;
  const probability = (rate: number | null) => ({
    probability: rate === null ? null : Math.round(rate * 10_000) / 10_000,
    source: (rate === null ? 'default' : 'baseline') as PredictionSource,
  });
  return {
    reservationId: input.reservationId,
    partySize: input.partySize,
    duration: stay
      ? { minutes: stay.minutes, source: 'baseline', samples: stay.samples, plannedMinutes: input.plannedMinutes }
      : { minutes: input.plannedMinutes, source: 'default', samples: 0, plannedMinutes: input.plannedMinutes },
    noShow: probability(baselines.noShow.rate),
    cancellation: probability(baselines.cancellation.rate),
  };
}

/** Expected guests per 30-minute slot of a business date (PRED-002); slots without history are left out. */
export function demandFor(baselines: Baselines, date: string): DemandSlot[] {
  const weekday = weekdayOf(date);
  const slots: DemandSlot[] = [];
  for (const [key, guests] of baselines.demand) {
    const [day, minute] = key.split('|').map(Number) as [number, number];
    if (day !== weekday || guests <= 0) continue;
    slots.push({
      time: `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`,
      guests,
    });
  }
  return slots.sort((a, b) => a.time.localeCompare(b.time));
}

/** Sums of probabilities: the expected number of no-shows or cancellations; null without history. */
export function expectedCount(predictions: ReservationPrediction[], pick: (p: ReservationPrediction) => number | null) {
  if (predictions.length === 0) return 0;
  const values = predictions.map(pick);
  if (values.some((value) => value === null)) return null;
  return Math.round((values as number[]).reduce((a, b) => a + b, 0) * 10) / 10;
}
