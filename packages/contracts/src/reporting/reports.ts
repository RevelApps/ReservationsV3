import { z } from 'zod';
import { ReservationSource } from '../reservations/reservation.ts';
import { LocalDateString } from '../services/service.ts';

/**
 * Reporting (block B21a; REP-001..004; register DR-88).
 *
 *   GET /orgs/{orgId}/locations/{locationId}/reports/summary?from&to   one location (report.read)
 *   GET /orgs/{orgId}/reports/summary?from&to                          every location (report.read, organisation)
 *
 * Every figure is computed from the location's own reservations with the
 * prototype's definitions (DR-88 b): every denominator is in the answer, a
 * rate without a denominator is null, an estimate says so, and revenue
 * figures (RevPASH, spend) are never estimated — they are not part of the
 * answer until reliable revenue data exists (DR-02).
 */

export const MAX_REPORT_DAYS = 366;
const daysBetween = (from: string, to: string) =>
  (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;

/** Business dates `from`–`to`, both included, at most 366 days. */
export const ReportQuery = z
  .strictObject({ from: LocalDateString, to: LocalDateString })
  .refine((q) => daysBetween(q.from, q.to) >= 0, { message: 'from ≤ to', path: ['to'] })
  .refine((q) => daysBetween(q.from, q.to) < MAX_REPORT_DAYS, {
    message: `at most ${MAX_REPORT_DAYS} days`,
    path: ['to'],
  });
export type ReportQuery = z.infer<typeof ReportQuery>;

/** A share with its parts: `rate` is count ÷ of (0–1), null when `of` is 0. */
export const Rate = z.object({ count: z.int(), of: z.int(), rate: z.number().nullable() });
export type Rate = z.infer<typeof Rate>;

/** Planned occupancy (DR-88 b): planned seat-hours of live reservations against available seat-hours. */
export const Occupancy = z.object({
  plannedSeatHours: z.number(),
  availableSeatHours: z.number(),
  /** null without available seat-hours (no service). */
  rate: z.number().nullable(),
});
export type Occupancy = z.infer<typeof Occupancy>;

/** The headline figures of a period (REP-001, REP-003). */
export const ReportFigures = z.object({
  /** Every reservation with a business date in the period. */
  booked: z.int(),
  /** Visit arrived, seated or done. */
  arrived: z.int(),
  /** Party sizes of the arrived reservations. */
  guests: z.int(),
  /** No-shows of the settled bookings (arrival time passed). */
  noShows: Rate,
  /** Cancellations of all bookings. */
  cancellations: Rate,
  /** Guests per arrived reservation; null without arrivals. */
  averagePartySize: z.number().nullable(),
  /** Measured from seated to left where both exist; otherwise the planned duration (`planned`, an estimate). */
  stay: z.object({
    minutes: z.int().nullable(),
    source: z.enum(['measured', 'planned']).nullable(),
    measuredVisits: z.int(),
  }),
  occupancy: Occupancy,
  /** Reservations with a table ÷ tables used, averaged over the services that had tables. */
  turns: z.object({ value: z.number().nullable(), services: z.int() }),
  /** Guests with a profile who arrived more than once ÷ guests with a profile. */
  repeat: Rate,
  /** Live reservations of the period still without a table. */
  withoutTable: z.int(),
});
export type ReportFigures = z.infer<typeof ReportFigures>;

/** One service on one business date (REP-002). */
export const ServiceReport = z.object({
  serviceId: z.uuid(),
  name: z.string(),
  /** Live reservations whose arrival falls in the service. */
  reservations: z.int(),
  guests: z.int(),
  occupancy: Occupancy,
  /** Reservations with a table ÷ tables used; null when no reservation had a table. */
  turns: z.number().nullable(),
});
export type ServiceReport = z.infer<typeof ServiceReport>;

/** One business date (REP-001). */
export const DayReport = z.object({
  date: LocalDateString,
  booked: z.int(),
  /** Party sizes of the live reservations (expected or there). */
  expectedGuests: z.int(),
  /** Party sizes of the arrived reservations. */
  guests: z.int(),
  noShows: z.int(),
  cancellations: z.int(),
  occupancy: Occupancy,
  services: z.array(ServiceReport),
});
export type DayReport = z.infer<typeof DayReport>;

export const LocationReport = z.object({
  locationId: z.uuid(),
  from: LocalDateString,
  to: LocalDateString,
  figures: ReportFigures,
  /** Guests of live reservations per weekday, Monday first (7 entries). */
  guestsPerWeekday: z.array(z.int()).length(7),
  /** Guests of live reservations per 30-minute arrival slot (local time), in time order; empty slots left out. */
  arrivals: z.array(z.object({ time: z.string().regex(/^\d{2}:\d{2}$/), guests: z.int() })),
  /** Arrived reservations per source, most first. */
  /** Arrived reservations and their guests per source; FEAT-024 P12 adds the guests (the prototype's yield pane). */
  sources: z.array(z.object({ source: ReservationSource, reservations: z.int(), guests: z.int() })),
  days: z.array(DayReport),
  /** FEAT-024 P12: the party sizes of the settled no-shows. */
  noShowGuests: z.int(),
});
export type LocationReport = z.infer<typeof LocationReport>;

/** REP-004: every location of the organisation side by side, and the organisation as a whole. */
export const OrganisationReport = z.object({
  organisationId: z.uuid(),
  from: LocalDateString,
  to: LocalDateString,
  locations: z.array(z.object({ locationId: z.uuid(), name: z.string(), figures: ReportFigures })),
  /** The organisation's figures from the summed parts; repeat visits count a guest across locations. */
  total: ReportFigures,
});
export type OrganisationReport = z.infer<typeof OrganisationReport>;

// ---- FEAT-014 item 4, FEAT-017: the Today screen (register DR-144, DR-154) ----

/** GET …/today?date — one business date; the location's today when left out. */
export const TodayQuery = z.strictObject({ date: LocalDateString.optional() });
export type TodayQuery = z.infer<typeof TodayQuery>;

/** The figures of one business date as the Today screen shows them. */
export const TodayFigures = z.object({
  /** Live reservations (confirmed or requested). */
  reservations: z.int(),
  /** Party sizes of the live reservations. */
  guests: z.int(),
  /** Planned occupancy 0–1 (as in Reports); null without a service. */
  occupancy: z.number().nullable(),
  noShows: z.int(),
});
export type TodayFigures = z.infer<typeof TodayFigures>;

export const TodayOverview = z.object({
  date: LocalDateString,
  /** The same weekday a week earlier (FEAT-014 item 4). */
  comparedWith: LocalDateString,
  figures: TodayFigures,
  /** The figures of `comparedWith`; null when that day had no reservations (the comparison is hidden). */
  previous: TodayFigures.nullable(),
  /** Seats of the location's live tables. */
  seats: z.int(),
  /** Guests of live reservations at the table at each half hour of the day (local time), in time order. */
  byTime: z.array(z.object({ time: z.string().regex(/^\d{2}:\d{2}$/), guests: z.int() })),
});
export type TodayOverview = z.infer<typeof TodayOverview>;

/** GET …/day-strip — the phone Bookings day strip (FEAT-017 item 3). */
export const DayStripQuery = z.strictObject({ from: LocalDateString.optional() });
export type DayStripQuery = z.infer<typeof DayStripQuery>;

/** Fourteen business dates from `from` (default: the location's today). */
export const DayStrip = z.object({
  from: LocalDateString,
  today: LocalDateString,
  days: z.array(
    z.object({
      date: LocalDateString,
      /** Live reservations (confirmed or request) and their guests. */
      reservations: z.int().min(0),
      guests: z.int().min(0),
      /** No service open on that date (no service, or every service closed by an exception or the week policy). */
      closed: z.boolean(),
    }),
  ),
});
export type DayStrip = z.infer<typeof DayStrip>;
