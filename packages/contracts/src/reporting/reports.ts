import { z } from 'zod';
import { GiftCardKind } from '../gift-cards/gift-cards.ts';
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

// ---- FEAT-025 handover item 12: gift card reports and the outstanding liability (register DR-171 g) ----
//
//   GET /orgs/{orgId}/locations/{locationId}/reports/gift-cards?from&to   one location (report.read + giftcard.read)
//   GET /orgs/{orgId}/reports/gift-cards?from&to                          the organisation (both, organisation-wide)
//
// Amounts are integer cents in `currency` (EUR in P1). Attribution (DR-171 g):
// a sale, an expiry and a cancellation count at the location that sold the
// card; a redemption and its reversal at the location where it was done; the
// liability belongs to the location that sold the card. At organisation scope
// every card and every entry counts once. VAT is not computed (FEATURE-PROMPT
// § 3.6: Guestit does not file VAT; the bookkeeper accounts for sales and
// redemptions).

/** Count and value of the cards sold. */
export const GiftCardSold = z.object({ count: z.int().min(0), cents: z.int() });
export type GiftCardSold = z.infer<typeof GiftCardSold>;

/** What happened in the period, by the attribution above. */
export const GiftCardPeriodFigures = z.object({
  soldGiftCards: GiftCardSold,
  soldPackages: GiftCardSold,
  /** Redemptions done here (gross; the reversals are apart). */
  redeemedCents: z.int(),
  /** Redemptions undone here. */
  reversedCents: z.int(),
  /** Written off at expiry, less what an extension of an expired card gave back. */
  expiredCents: z.int(),
  /** Written off by a cancellation. */
  cancelledCents: z.int(),
});
export type GiftCardPeriodFigures = z.infer<typeof GiftCardPeriodFigures>;

/**
 * The liability at the end of `asOf` of the cards sold here (every card at
 * organisation scope), over all time: outstanding = issued − redeemed +
 * reversed − expired − cancelled (FEAT-025 acceptance 9). Here `redeemed` and
 * `reversed` count those cards wherever they were used.
 */
export const GiftCardLiability = z.object({
  asOf: LocalDateString,
  issuedCents: z.int(),
  redeemedCents: z.int(),
  reversedCents: z.int(),
  expiredCents: z.int(),
  cancelledCents: z.int(),
  outstandingCents: z.int(),
});
export type GiftCardLiability = z.infer<typeof GiftCardLiability>;

/** One product: its sales, redemptions and expiry in the period, and what its cards still hold at the end. */
export const GiftCardProductFigures = z.object({
  productId: z.uuid(),
  name: z.string(),
  kind: GiftCardKind,
  /** An organisation-wide product (DR-171 d). */
  shared: z.boolean(),
  sold: GiftCardSold,
  /** Redeemed in the period, net of reversals (as the list totals count it). */
  redeemedCents: z.int(),
  expiredCents: z.int(),
  outstandingCents: z.int(),
});
export type GiftCardProductFigures = z.infer<typeof GiftCardProductFigures>;

/** One calendar month of the twelve up to and including the month of `to`; the last one ends at `to`. */
export const GiftCardMonth = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  soldCents: z.int(),
  redeemedCents: z.int(),
  reversedCents: z.int(),
  expiredCents: z.int(),
  cancelledCents: z.int(),
  /** The liability at the month's end (at `to` for the last month). */
  outstandingCents: z.int(),
});
export type GiftCardMonth = z.infer<typeof GiftCardMonth>;

/** Packages booked through the booking page with their code (FEAT-025 slice 3; DR-170). */
export const GiftCardPackageBookings = z.object({
  /** Package claims made in the period (the local date of the booking, in the location's zone). */
  booked: z.int().min(0),
  /** Package claims redeemed in the period (on arrival, or by staff). */
  redeemed: z.int().min(0),
});
export type GiftCardPackageBookings = z.infer<typeof GiftCardPackageBookings>;

export const GiftCardReport = z.object({
  /** The location; null at organisation scope. */
  locationId: z.uuid().nullable(),
  from: LocalDateString,
  to: LocalDateString,
  currency: z.string(),
  period: GiftCardPeriodFigures,
  liability: GiftCardLiability,
  /** Products with anything to show, by name. */
  products: z.array(GiftCardProductFigures),
  /** Twelve months, oldest first. */
  months: z.array(GiftCardMonth).length(12),
  packages: GiftCardPackageBookings,
  /** Organisation scope only: each location's figures (empty at location scope); they add up to the totals. */
  locations: z.array(
    z.object({
      locationId: z.uuid(),
      name: z.string(),
      period: GiftCardPeriodFigures,
      liability: GiftCardLiability,
      packages: GiftCardPackageBookings,
    }),
  ),
});
export type GiftCardReport = z.infer<typeof GiftCardReport>;
