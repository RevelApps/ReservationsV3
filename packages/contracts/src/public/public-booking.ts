import { z } from 'zod';
import { WidgetDesign, WidgetDesignResponse } from '../widget/widget-design.ts';
import { ReservationTypeTranslations } from '../reservations/reservation-types.ts';
import { LocalDateString, LocalTimeOfDay } from '../services/service.ts';
import { BookingStatus, ReservationLanguage, VisitStatus } from '../reservations/reservation.ts';
import { OfferTranslations, WidgetCorners, WidgetHeadings, WidgetStyle } from '../settings/settings.ts';
import { PublicSibling } from '../hq/hq.ts';
import { PublicMenu } from '../settings/menus.ts';
import { ExperienceChoice, RewardBasis } from '../experiences/experiences.ts';
import { GiftCardCode } from '../gift-cards/gift-cards.ts';
import { OpeningHoursBlock } from '../tenancy/location.ts';

/**
 * The public booking API and guest self-service (block B15; RES-002, RES-013,
 * RES-014; decisions B10, B17). No session and no CSRF; the scope comes from
 * the location's public slug or from the manage token, never from a body.
 *   GET  /public/book/{slug}                          the location's booking facts
 *   GET  /public/book/{slug}/availability?date&pax    INDICATIVE times (online)
 *   GET  /public/book/{slug}/availability/month?month&pax
 *   POST /public/book/{slug}/holds                    holds a table while the guest completes the booking
 *   POST /public/book/{slug}/reservations             books (online channel)
 *   GET  /public/book/{slug}/experiences?date&time&pax  Booking Experience offers (block B32; experiences.ts)
 *   POST /public/book/{slug}/experience-events          shown / selected counts (block B32; P13)
 *   GET  /manage/{token} · POST /manage/{token}/cancel   guest self-service
 * Every route is rate limited per IP (writes also per location); a captcha
 * (header X-Captcha-Token) is asked only when abuse signals fire, never for an
 * ordinary booking. Mutations take an Idempotency-Key.
 */

export const CAPTCHA_HEADER = 'X-Captcha-Token';
/**
 * DR-191 (K), review round 4: the guest's gift card code on availability and
 * holds (a header, never the URL), so a package's staff-only type is offered.
 */
export const GIFT_CARD_CODE_HEADER = 'X-Gift-Card-Code';

const Instant = z.iso.datetime({ offset: true });
const PartySize = z.coerce.number().int().min(1).max(1000);

export const PublicSlug = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  .min(3)
  .max(63);

/**
 * Whether guests can book this location online (block B37; register DR-77).
 * `closed`: the page shows a closed message and offers no booking. Block B37
 * always answers `open`; block B28 answers `closed` for a location whose trial
 * ended (ONB-008).
 */
export const PublicBookingState = z.enum(['open', 'closed']);
export type PublicBookingState = z.infer<typeof PublicBookingState>;

/**
 * The captcha the page shows when the server answers 403 CAPTCHA_REQUIRED
 * (decision B10; register DR-67 a, DR-77 a): `turnstile` = Cloudflare
 * Turnstile, the provider for now (free; an EU service may follow);
 * `unconfigured` means a challenge cannot be solved online (the page refers the
 * guest to the restaurant); `test` is the test double of the end-to-end tests
 * and local development, never allowed in production.
 */
export const CaptchaProvider = z.enum(['unconfigured', 'test', 'turnstile']);
/** The answer the `test` provider's challenge produces and its verifier accepts. */
export const TEST_CAPTCHA_TOKEN = 'captcha-test-pass';
export type CaptchaProvider = z.infer<typeof CaptchaProvider>;

/**
 * What a page needs to show the captcha: the provider and, for `turnstile`,
 * the public site key of the widget (TURNSTILE_SITE_KEY on the api). The
 * secret key never leaves the api.
 */
export const CaptchaSettings = z.object({
  provider: CaptchaProvider,
  siteKey: z.string().min(1).optional(),
});
export type CaptchaSettings = z.infer<typeof CaptchaSettings>;

export const PublicLocation = z.object({
  name: z.string(),
  /**
   * Block B28b (DR-83 a): the restaurant's trial has ended and it is not a
   * customer yet — the page says so and holds and bookings are refused
   * (403 PUBLIC_BOOKING_CLOSED). Existing bookings can still be cancelled.
   */
  bookingClosed: z.boolean(),
  town: z.string(),
  /** Null without a number, and while the location hides it from guests (DR-191 (1)). */
  phone: z.string().nullable(),
  timeZone: z.string(),
  /** DR-191 (2): the opening hours to show (information only; times to book come from availability). */
  openingHours: z.array(OpeningHoursBlock),
  /** The location's calendar date now. */
  today: LocalDateString,
  /** Online parties above this become a request (RES-014), or cannot book online when requests are off. */
  onlineMaxParty: z.int(),
  groupRequestsEnabled: z.boolean(),
  leadMinutes: z.int(),
  horizonDays: z.int(),
  /** Guests cancel free of charge up to and including exactly this many hours before arrival. */
  cancelHours: z.int(),
  languages: z.array(ReservationLanguage),
  /** FEAT-019: the language the guest pages start in when neither the link nor the browser names one. */
  defaultLanguage: ReservationLanguage,
  /**
   * Block B22a (SET-003): the widget's styling and requested fields; name and
   * e-mail are always required and an asked phone is required. ZC item 11:
   * `requireOccasion` / `requireNote` make an asked occasion or note required
   * as well (absent = optional). Every required field is enforced on booking.
   */
  widget: z.object({
    style: WidgetStyle,
    accent: z.string(),
    headings: WidgetHeadings,
    corners: WidgetCorners,
    askPhone: z.boolean(),
    askOccasion: z.boolean(),
    askNote: z.boolean(),
    requireOccasion: z.boolean().optional(),
    requireNote: z.boolean().optional(),
    askMarketing: z.boolean(),
    fullerTimesHint: z.boolean(),
    showOffers: z.boolean(),
  }),
  /**
   * FEAT-021: the published widget design (or the default derived from the
   * look settings above until the first Publish); package entries only for
   * the reservation types offered here.
   */
  design: WidgetDesign,
  /** Block B22a (SET-007): shown to the guest, never charged in V1 (decision B19); null = no deposit. */
  deposit: z.object({ fromParty: z.int(), perGuest: z.string(), currency: z.string() }).nullable(),
  /** Block B22a (SET-004): the offers a guest can book online from today on (empty when the widget hides them). */
  offers: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      description: z.string(),
      translations: OfferTranslations,
      weekdays: z.array(z.int()),
      fromTime: LocalTimeOfDay.nullable(),
      toTime: LocalTimeOfDay.nullable(),
      minParty: z.int(),
      maxParty: z.int().nullable(),
      validFrom: LocalDateString.nullable(),
      validTo: LocalDateString.nullable(),
    }),
  ),
  /**
   * Block B22c (HQ-007; DR-75 d): the group's other active locations that are
   * suggested, empty when the organisation suggests none. The page shows
   * them when a date is full (block B37).
   */
  siblings: z.array(PublicSibling),
  /** FEAT-024 P9 (DR-161 ab): the published menu cards with a clean PDF, in the restaurant's order. */
  menus: z.array(PublicMenu),
  /**
   * Block B29 (RES-015; FEAT-003 C1–C7): the reservation types the guest must
   * choose from, names only and in the restaurant's order — never a colour
   * (C6). Present only while the location asks for a type and has an active
   * one; otherwise the key is absent and the page is unchanged (C7; acceptance 5).
   */
  reservationTypes: z
    .array(
      z.object({
        id: z.uuid(),
        name: z.string(),
        translations: ReservationTypeTranslations,
        /** FEAT-020: the weekdays (ISO 1–7) the type is offered on; empty = every day. */
        weekdays: z.array(z.int().min(1).max(7)),
        /** DR-191 (K): the dates it is offered, both inclusive (local); null = no limit. Staff-only types are never listed. */
        validFrom: LocalDateString.nullable().optional(),
        validUntil: LocalDateString.nullable().optional(),
      }),
    )
    .optional(),
  /**
   * Block B32 (FEAT-007 P18; DR-95 d): true while the master switch is on and
   * the location has a published experience. Only then does the page ask for
   * offers; false leaves the booking flow exactly as without the feature.
   */
  bookingExperiences: z.boolean(),
  /** FEAT-039 (DR-199): the page reports its attempt steps only when the location measures. */
  measureAttempts: z.boolean().default(false),
  /**
   * Block B33 (FEAT-009 P4): `paused` while the owner paused or switched off
   * Google — a visitor who came with `?ref=google` sees the phone number
   * instead of the booking flow, and a Google-tagged booking is refused
   * (409 GOOGLE_PAUSED). The plain link keeps working.
   */
  google: z.enum(['open', 'paused']),
  /** Block B37: open or closed for online booking (see PublicBookingState). */
  publicBooking: PublicBookingState,
  /** Block B37: the captcha the page shows when one is asked (see CaptchaSettings; DR-77 a: Turnstile). */
  captcha: CaptchaSettings,
  /**
   * FEAT-024 P8 (DR-161 s): the coming closures that ask for a notice on the
   * widget (online, from today to the booking horizon), earliest first —
   * the period, the closed part of the day (null = whole day) and the
   * restaurant's own text. Never the team note or the internal reason.
   */
  notices: z.array(
    z.object({
      dateFrom: LocalDateString,
      dateTo: LocalDateString,
      closedFrom: LocalTimeOfDay.nullable(),
      closedTo: LocalTimeOfDay.nullable(),
      text: z.string().nullable(),
    }),
  ),
});
export type PublicLocation = z.infer<typeof PublicLocation>;
/** PublicLocation as the booking page reads it: the design tolerant (ZC tolerant read). */
export const PublicLocationResponse = PublicLocation.extend({ design: WidgetDesignResponse });

/** FEAT-020: `type` is the reservation type the guest chose; its days, times and zones then apply. */
export const PublicAvailabilityQuery = z.strictObject({
  date: LocalDateString,
  pax: PartySize,
  type: z.uuid().optional(),
});
export type PublicAvailabilityQuery = z.infer<typeof PublicAvailabilityQuery>;

export const PublicAvailabilityMonthQuery = z.strictObject({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'YYYY-MM'),
  pax: PartySize,
  type: z.uuid().optional(),
});
export type PublicAvailabilityMonthQuery = z.infer<typeof PublicAvailabilityMonthQuery>;

/** The server chooses the table; the guest chooses only the time and the party size. */
export const PublicHoldRequest = z.strictObject({
  date: LocalDateString,
  time: LocalTimeOfDay,
  occurrence: z.enum(['first', 'second']).nullable().optional(),
  partySize: z.int().min(1).max(1000),
  /**
   * Block B32: the hold is for this experience's offer, so it lasts the
   * experience's table duration (FEAT-007 P8). The offer itself is checked when booking.
   */
  experienceId: z.uuid().optional(),
  /** FEAT-020: the reservation type the guest chose; the server then picks a table its zones allow. */
  reservationTypeId: z.uuid().optional(),
});
export type PublicHoldRequest = z.infer<typeof PublicHoldRequest>;

export const PublicHold = z.object({
  id: z.uuid(),
  date: LocalDateString,
  time: LocalTimeOfDay,
  startAt: Instant,
  durationMinutes: z.int(),
  partySize: z.int(),
  /** The hold stops counting at this instant; book before it. */
  expiresAt: Instant,
});
export type PublicHold = z.infer<typeof PublicHold>;

export const PublicReservationRequest = z.strictObject({
  /** A live hold of the same date, time and party (recommended): booking consumes it atomically. */
  holdId: z.uuid().nullable().optional(),
  date: LocalDateString,
  time: LocalTimeOfDay,
  occurrence: z.enum(['first', 'second']).nullable().optional(),
  partySize: z.int().min(1).max(1000),
  language: ReservationLanguage,
  guest: z.strictObject({
    name: z.string().trim().min(1).max(200),
    email: z.email().max(254),
    phone: z.string().trim().min(6).max(32).optional(),
    marketingConsent: z.boolean().optional(),
  }),
  /** ZC item 11: required (422 `occasion` / `note` `required`) while the widget asks and requires it. */
  occasion: z.string().trim().min(1).max(200).optional(),
  note: z.string().trim().min(1).max(1000).optional(),
  /**
   * Marketing source from the booking link, for example `google` from
   * ?ref=google — stored as `source = google`, `source_detail = link`
   * (block B33; DR-96); refused with 409 GOOGLE_PAUSED while Google is paused.
   */
  ref: z
    .string()
    .regex(/^[a-z0-9_.-]{1,50}$/)
    .optional(),
  /**
   * FEAT-026 (§ 8): the campaign whose button opened the page (`?ref=campaign&cid=<id>`).
   * With `ref = campaign` and a campaign of this location it is stored as
   * `source_detail`, so the campaign's results count the booking; anything
   * else is ignored (never an error: a guest must always be able to book).
   */
  campaignId: z.uuid().optional(),
  /** An active, online offer valid for this booking (block B22a; SET-004); null = none. */
  offerId: z.uuid().nullable().optional(),
  /**
   * Block B29: one of `PublicLocation.reservationTypes` — required while the
   * location lists any (422 `reservationTypeId` `required`); refused while it
   * lists none (422 `unknown`). A type switched off after the page loaded is still accepted
   * (FEAT-003 § 7).
   */
  reservationTypeId: z.uuid().optional(),
  /**
   * Block B32 (FEAT-007 P5): the Booking Experience the guest took; `time` is
   * its alternative. The server repeats the offer rule inside the booking
   * transaction; if it no longer holds, nothing is booked (409
   * EXPERIENCE_UNAVAILABLE with the reason in `details`).
   */
  experience: ExperienceChoice.optional(),
  /**
   * FEAT-025 slice 3 (DR-170): a gift card or package code. A package is
   * reserved for this booking in its transaction (its reservation type is
   * used, the date must be on or before its last day); a gift card is only
   * noted. A code that cannot be used: 404 GIFT_CARD_NOT_FOUND, nothing booked.
   */
  giftCardCode: GiftCardCode.optional(),
});
export type PublicReservationRequest = z.infer<typeof PublicReservationRequest>;

/** Block B32 (FEAT-007 P4, P14): the reward as the guest reads it; never the internal name. */
export const PublicExperience = z.object({
  title: z.string(),
  rewardLabel: z.string(),
  rewardBasis: RewardBasis,
  rewardQuantity: z.int(),
  /** The pieces for this party (rewardTotal). */
  total: z.int(),
  conditions: z.string().nullable(),
  /** The guest's own first choice. */
  originalTime: z.string(),
  /** False once staff dropped the reward after a change (O2). */
  active: z.boolean(),
});
export type PublicExperience = z.infer<typeof PublicExperience>;

export const PublicReservation = z.object({
  id: z.uuid(),
  date: LocalDateString,
  time: LocalTimeOfDay,
  startAt: Instant,
  durationMinutes: z.int(),
  partySize: z.int(),
  /** `request`: a large party; the restaurant confirms later (RES-014). */
  bookingStatus: BookingStatus,
  language: ReservationLanguage,
  /** The guest's own link; it works until the planned end of the visit. Shown once. */
  manageUrl: z.string(),
  /** Block B32: the Booking Experience agreed with this booking, or null. */
  experience: PublicExperience.nullable(),
});
export type PublicReservation = z.infer<typeof PublicReservation>;

export const PublicReservationResult = z.object({ reservation: PublicReservation });
export type PublicReservationResult = z.infer<typeof PublicReservationResult>;

/** What the guest sees on the manage page (RES-013). */
export const ManageView = z.object({
  reservation: z.object({
    date: LocalDateString,
    time: LocalTimeOfDay,
    startAt: Instant,
    durationMinutes: z.int(),
    partySize: z.int(),
    bookingStatus: BookingStatus,
    visitStatus: VisitStatus,
    language: ReservationLanguage,
    guestName: z.string().nullable(),
    /** Block B29 (decision B13): the type's name, never its colour; null without a type. */
    reservationType: z.string().nullable(),
    /** Block B32 (FEAT-007 P4): the agreed Booking Experience, or null. */
    experience: PublicExperience.nullable(),
  }),
  /**
   * `timeZone` (block B37): the location's IANA zone, to show `cancelUntil` on its wall clock.
   * `phone` is null while the location hides it from guests (DR-191 (1)); `openingHours` are
   * information only (DR-191 (2)).
   */
  location: z.object({
    name: z.string(),
    town: z.string(),
    phone: z.string().nullable(),
    timeZone: z.string(),
    openingHours: z.array(OpeningHoursBlock),
  }),
  /** The last instant a free cancellation is possible (inclusive). */
  cancelUntil: Instant,
  canCancel: z.boolean(),
  /**
   * ZC item 1: the deadline has passed but the restaurant still lets the guest cancel online; a
   * cancellation now is marked late (never charged). Always sent by the server.
   */
  lateCancel: z.boolean().optional(),
  /**
   * FEAT-022 (DR-147, DR-159): the guest may change date, time and party size
   * themselves — a confirmed booking, inside the cancellation window, without a
   * locked table or an agreed Booking Experience. `maxPartySize` is the online
   * limit of the location.
   */
  canChange: z.boolean(),
  /** ZC item 3: the last instant a change is possible online (inclusive); optional for older clients. */
  changeUntil: Instant.optional(),
  maxPartySize: z.int().min(1),
  /**
   * ZC item 6: the time the restaurant proposed for this request, which the
   * guest may accept (POST /manage/{token}/proposal/accept); null without one.
   * Only the date and time, nothing of the staff side.
   */
  proposal: z.object({ date: LocalDateString, time: LocalTimeOfDay }).nullable().optional(),
});
export type ManageView = z.infer<typeof ManageView>;

/**
 * ZC item 6: the proposal the guest accepts, exactly as the manage page showed
 * it (`ManageView.proposal`). A proposal replaced in the meantime is not
 * accepted (409 NO_PROPOSAL), so a stale page never confirms another time.
 */
export const AcceptProposalRequest = z.strictObject({ date: LocalDateString, time: LocalTimeOfDay });
export type AcceptProposalRequest = z.infer<typeof AcceptProposalRequest>;

export const ManageCancelRequest = z.strictObject({
  /**
   * ZC item 1: the guest saw that the free-cancellation deadline has passed and confirms a late
   * cancellation (the page showed `lateCancel`). Without it a late cancellation is refused with
   * 409 LATE_CANCEL_NOT_CONFIRMED and nothing changes. The server still decides whether it is late.
   */
  acceptLate: z.boolean().optional(),
});
export type ManageCancelRequest = z.infer<typeof ManageCancelRequest>;

/** FEAT-022: the times the guest may change to; the reservation's own type applies. */
export const ManageAvailabilityQuery = z.strictObject({ date: LocalDateString, pax: PartySize });
export type ManageAvailabilityQuery = z.infer<typeof ManageAvailabilityQuery>;
export const ManageAvailabilityMonthQuery = z.strictObject({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'YYYY-MM'),
  pax: PartySize,
});
export type ManageAvailabilityMonthQuery = z.infer<typeof ManageAvailabilityMonthQuery>;
/** FEAT-022: the new date, time and party size; the server checks them like a new online booking. */
export const ManageChangeRequest = z.strictObject({
  date: LocalDateString,
  time: LocalTimeOfDay,
  occurrence: z.enum(['first', 'second']).nullable().optional(),
  partySize: PartySize,
});
export type ManageChangeRequest = z.infer<typeof ManageChangeRequest>;
