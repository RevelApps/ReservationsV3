import { z } from 'zod';
import { LocalDateString, LocalTimeOfDay } from '../services/service.ts';

/**
 * Booking analysis (FEAT-039, register DR-199): phase 1 of the revenue manager brief.
 *
 * It follows each widget attempt from opening the widget to a confirmed booking. The widget sends
 * the steps only it can see; the server records the searches it answers and the bookings it makes.
 *
 *   POST /public/book/{slug}/attempt-events                                         (no session; 202)
 *   GET  /orgs/{orgId}/locations/{locationId}/reports/booking-analysis?from&to&…     (report.read)
 *
 * No names, contact details, free text, payment data or device fingerprints: an attempt is a random
 * id the page makes, and the device is only a category from the screen width. Measuring never stops
 * a search or a booking.
 */

/** The steps the widget reports. The server records `availability_*` and `booking_confirmed` itself. */
export const ATTEMPT_CLIENT_KINDS = [
  'widget_opened',
  'preference_selected',
  'offer_viewed',
  'slot_selected',
  'form_started',
  'booking_submitted',
  'booking_failed',
  'technical_error',
  // Signals that the shown days or times did not fit (no wish asked): the month calendar, other weeks, all times.
  'calendar_opened',
  'week_browsed',
  'all_times_opened',
  // The party is above the online maximum and requests are off: the widget shows no times (partySize set).
  'party_too_large',
] as const;
export const AttemptClientKind = z.enum(ATTEMPT_CLIENT_KINDS);
export type AttemptClientKind = z.infer<typeof AttemptClientKind>;

export const ATTEMPT_SERVER_KINDS = ['availability_requested', 'availability_returned', 'booking_confirmed'] as const;
export const AttemptEventKind = z.enum([...ATTEMPT_CLIENT_KINDS, ...ATTEMPT_SERVER_KINDS]);
export type AttemptEventKind = z.infer<typeof AttemptEventKind>;

/** From the screen width only; never a fingerprint. */
export const AttemptDevice = z.enum(['mobile', 'tablet', 'desktop', 'unknown']);
export type AttemptDevice = z.infer<typeof AttemptDevice>;

/** `embed`: the widget on the restaurant's own site. `page`: the booking page itself. */
export const AttemptSurface = z.enum(['embed', 'page']);
export type AttemptSurface = z.infer<typeof AttemptSurface>;

/**
 * What the guest asked for. `explicit`: the guest chose a time before seeing the offer. `period`:
 * only a part of the day. `unknown`: no wish was asked; a time the page filled in is not a wish.
 */
export const AttemptPreference = z.enum(['explicit', 'period', 'unknown']);
export type AttemptPreference = z.infer<typeof AttemptPreference>;

/** A safe error code, never a message: letters, digits, dot, dash, underscore. */
export const AttemptErrorCode = z.string().regex(/^[a-z0-9_.-]{1,40}$/);

/** The headers the widget sends on its searches and its booking, so the server can link them to the attempt. */
export const ATTEMPT_HEADER = 'X-Booking-Attempt';
export const ATTEMPT_QUERY_HEADER = 'X-Booking-Query';
export const ATTEMPT_DEVICE_HEADER = 'X-Booking-Device';

export const AttemptEventRequest = z.strictObject({
  /** Random per event; a repeat of the same id changes nothing. */
  eventId: z.uuid(),
  attemptId: z.uuid(),
  queryId: z.uuid().nullable().default(null),
  kind: AttemptClientKind,
  device: AttemptDevice,
  surface: AttemptSurface,
  date: LocalDateString.nullable().default(null),
  partySize: z.int().min(1).max(1000).nullable().default(null),
  preference: AttemptPreference.nullable().default(null),
  desiredTime: LocalTimeOfDay.nullable().default(null),
  /** `offer_viewed`: the times the guest saw. */
  offeredTimes: z.array(LocalTimeOfDay).max(200).nullable().default(null),
  chosenTime: LocalTimeOfDay.nullable().default(null),
  errorCode: AttemptErrorCode.nullable().default(null),
});
export type AttemptEventRequest = z.input<typeof AttemptEventRequest>;

const Ratio = z.object({
  numerator: z.int(),
  denominator: z.int(),
  /** Null when the denominator is 0: "onvoldoende gegevens". */
  share: z.number().nullable(),
});
export type Ratio = z.infer<typeof Ratio>;

/** The categories of the first valid answer to an attempt's first search. They exclude each other. */
export const AnswerOutcome = z.enum(['preference_available', 'alternative_only', 'no_offer', 'unknown_with_offer']);
export type AnswerOutcome = z.infer<typeof AnswerOutcome>;

/** What a confirmed attempt booked, compared with its first wish. First match wins, in this order. */
export const BookedAs = z.enum(['preference', 'other_party', 'other_date', 'other_time', 'unknown']);
export type BookedAs = z.infer<typeof BookedAs>;

export const AnalysisPeriod = z.enum(['lunch', 'afternoon', 'dinner', 'late']);
export type AnalysisPeriod = z.infer<typeof AnalysisPeriod>;

export const BookingAnalysisQuery = z.strictObject({
  from: LocalDateString,
  to: LocalDateString,
  partySize: z.coerce.number().int().min(1).max(1000).optional(),
  /** ISO weekday of the desired date: 1 = Monday. */
  weekday: z.coerce.number().int().min(1).max(7).optional(),
  period: AnalysisPeriod.optional(),
  device: AttemptDevice.optional(),
});
export type BookingAnalysisQuery = z.infer<typeof BookingAnalysisQuery>;

const Count = z.int();

/**
 * Why the online channel left an arrival time out (FEAT-039 § missed demand), from the engine itself. All but
 * `full` are the restaurant's own settings: `online_max` the online maximum party, `booking_window` the lead time
 * or the horizon, `online_closed` a time the service closes online, `limit` the limit per arrival or per service,
 * `type_rule` the rules of the reservation type, `table_rule` a table or zone setting (not online, zone limit,
 * minimum party, blocked, excluded or a request zone). `full`: no fitting table is free.
 */
export const WITHHELD_REASONS = [
  'online_max',
  'booking_window',
  'online_closed',
  'limit',
  'type_rule',
  'table_rule',
  'full',
] as const;
export const WithheldReason = z.enum(WITHHELD_REASONS);
export type WithheldReason = z.infer<typeof WithheldReason>;
/** Why an attempt that got no time at all ended without a booking: a withheld reason, no time left, or unknown. */
export const MISSED_REASONS = [...WITHHELD_REASONS, 'no_times', 'unknown'] as const;
export const MissedReason = z.enum(MISSED_REASONS);
export type MissedReason = z.infer<typeof MissedReason>;
const MissedGroup = z.object({ attempts: Count, guests: Count });

export const BookingAnalysis = z.object({
  locationId: z.uuid(),
  from: LocalDateString,
  to: LocalDateString,
  timeZone: z.string(),
  /** The measurement plan these figures follow; a new plan gets a new version. */
  measureVersion: z.string(),
  /** `off`: not switched on for this location. `ready`: on, nothing measured yet ("Klaar voor nulmeting"). */
  status: z.enum(['off', 'ready', 'measuring']),
  /** Attempts the filters left out because the filtered field is not known for them. */
  excludedUnknown: Count,
  /** The main question, for closed attempts of two with an explicit wish that was not offered. */
  headline: z.object({
    partySize: z.int(),
    refused: Count,
    bookedAlternative: Count,
    noConfirmation: Count,
    technicalFailure: Count,
    noConfirmationShare: Ratio,
    /** The same share for attempts of two whose wish was offered, for comparison. */
    comparisonNoConfirmationShare: Ratio,
    /** Whether the wish can be measured at all: false while the widget asks for no wish. */
    preferenceMeasurable: z.boolean(),
  }),
  funnel: z.object({
    opened: Count,
    searched: Count,
    answered: Count,
    offerViewed: Count,
    slotSelected: Count,
    formStarted: Count,
    submitted: Count,
    confirmed: Count,
    guests: Count,
    technicalErrors: Count,
    open: Count,
    pendingRequests: Count,
    cancelled: Count,
    /** Attempts that opened the month calendar, browsed to other weeks, or opened all times. */
    signals: z.object({ calendar: Count, weeks: Count, allTimes: Count }),
    fromOpened: Ratio,
    fromSearched: Ratio,
    /** Steps the widget does not report, or that were never seen in this period. */
    notMeasured: z.array(z.string()),
  }),
  /**
   * What the widget leaves on the table. `byReason`: closed attempts without a booking that never got a time, with
   * the reason that hid the most times (a setting before `full`). `withheld`: per reason the searches and times the
   * online channel left out; an upper bound of what other settings could offer, not refused bookings.
   */
  missed: z.object({
    byReason: z.array(z.object({ reason: MissedReason, attempts: Count, guests: Count })),
    noTime: MissedGroup,
    leftWithOffer: MissedGroup,
    withheld: z.array(z.object({ reason: WithheldReason, searches: Count, times: Count })),
  }),
  availability: z.object({
    outcomes: z.array(z.object({ outcome: AnswerOutcome, attempts: Count, booked: Count })),
    bookedAs: z.array(z.object({ as: BookedAs, attempts: Count })),
    comparison: z.array(
      z.object({
        weekday: z.int(),
        period: AnalysisPeriod.nullable(),
        horizon: z.enum(['same_day', 'week', 'month', 'later']),
        refused: Ratio,
        offered: Ratio,
        differencePoints: z.number().nullable(),
        small: z.boolean(),
      }),
    ),
    /** Desired date's weekday × desired half hour (null = no explicit time), with the counts behind it. */
    pattern: z.array(
      z.object({
        weekday: z.int(),
        halfHour: LocalTimeOfDay.nullable(),
        attempts: Count,
        refused: Count,
        booked: Count,
      }),
    ),
  }),
  quality: z.object({
    attempts: Count,
    withExplicitPreference: Ratio,
    /** Confirmed widget bookings in the period, from the reservations themselves, linked to exactly one attempt. */
    linkedBookings: Ratio,
    /** Attempts that say they booked, without a reservation found. */
    linkedWithoutReservation: Count,
    missingPartySize: Count,
    missingDevice: Count,
    lastEventAt: z.iso.datetime({ offset: true }).nullable(),
    firstEventAt: z.iso.datetime({ offset: true }).nullable(),
    /** The review thresholds of the measurement plan, and whether this period meets them. */
    review: z.array(
      z.object({ check: z.string(), value: z.number().nullable(), target: z.number(), met: z.boolean() }),
    ),
  }),
});
export type BookingAnalysis = z.infer<typeof BookingAnalysis>;
