import { z } from 'zod';
import { Locale } from '../common/locale.ts';
import { Salutation } from '../common/salutation.ts';
import { InvoiceDetails, InvoiceDetailsInput } from './invoice-details.ts';
import { ReservationTypeFilter } from './reservation-types.ts';
import { ExperienceDecision, ReservationExperience } from '../experiences/experiences.ts';
import { TableAttribute } from '../floor/floor.ts';
import { LocalDateString, LocalTimeOfDay } from '../services/service.ts';

/**
 * Reservations of one location (block B15; RES-001, RES-003..006, RES-010,
 * RES-014; registers DR-61..67). Routes under /orgs/{orgId}/locations/{locationId}:
 *   GET   /reservations?businessDate&status&zone&q&unassigned  reservation.read
 *         /reservations?from&to&unassigned=true                (block B18: the "to be assigned" work list)
 *   POST  /reservations                                        reservation.create (+ table.assign with a table,
 *                                                              + reservation.overbook with an override other than
 *                                                                too-small, DR-210)
 *   GET   /reservations/{reservationId}                        reservation.read
 *   PATCH /reservations/{reservationId}                        reservation.modify (+ table.assign on a seat change)
 *   POST  /reservations/{reservationId}/cancel                 reservation.cancel
 *   POST  /reservations/{reservationId}/visit                  reservation.service
 *   POST  /reservations/{reservationId}/phase                  reservation.service (block B22a)
 * Every rule is enforced by the server: the capacity check runs under the
 * capacity lock for every create and every change that touches capacity.
 */

const Instant = z.iso.datetime({ offset: true });
const Occurrence = z.enum(['first', 'second']);
const Money = z.string().regex(/^\d{1,8}(\.\d{1,2})?$/, 'amount: up to two decimals');

export const BookingStatus = z.enum(['confirmed', 'request', 'cancelled', 'no_show']);
export type BookingStatus = z.infer<typeof BookingStatus>;
export const VisitStatus = z.enum(['expected', 'arrived', 'seated', 'done']);
export type VisitStatus = z.infer<typeof VisitStatus>;
export const ReservationSource = z.enum(['widget', 'google', 'thefork', 'phone', 'walkin', 'manual', 'import']);
export type ReservationSource = z.infer<typeof ReservationSource>;
/** The sources a client may name; `import` is set only by an import commit (block B25; DR-103). */
export const BookableSource = ReservationSource.exclude(['import']);
export const ReservationLanguage = Locale;

/** DR-207: tables of one zone staff put together; the server finds or makes their combination and keeps it. */
export const JoinedTables = z.strictObject({ type: z.literal('tables'), ids: z.array(z.uuid()).min(2).max(20) });

/** A table or combination (with a table), or a zone without a table (CAP-008). */
export const SeatChoice = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('table'), id: z.uuid() }),
  z.strictObject({ type: z.literal('combination'), id: z.uuid() }),
  z.strictObject({ type: z.literal('zone'), id: z.uuid() }),
  JoinedTables,
]);
export type SeatChoice = z.infer<typeof SeatChoice>;

/**
 * FEAT-023 (register DR-160 b): the seat of a new staff booking may be left to
 * the server — the table an online booking would get, or no table (assigned
 * later) when none is free.
 */
export const CreateSeatChoice = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('table'), id: z.uuid() }),
  z.strictObject({ type: z.literal('combination'), id: z.uuid() }),
  z.strictObject({ type: z.literal('zone'), id: z.uuid() }),
  z.strictObject({ type: z.literal('auto') }),
  JoinedTables,
]);
export type CreateSeatChoice = z.infer<typeof CreateSeatChoice>;

/** FEAT-023 (DR-160 b): Mr, Mrs, Fam., Company — display only (kept in `common/` since DR-189). */
export { Salutation };

/** The contact as the booker gives it; matched to a guest profile on email or phone, never on the name. */
export const GuestContact = z.strictObject({
  name: z.string().trim().min(1).max(200),
  /**
   * FEAT-023: the name in parts. With a last name the server stores
   * `first last` as the name; the company counts only with salutation company.
   */
  salutation: Salutation.nullable().optional(),
  firstName: z.string().trim().max(100).nullable().optional(),
  lastName: z.string().trim().max(200).nullable().optional(),
  companyName: z.string().trim().max(200).nullable().optional(),
  email: z.email().max(254).optional(),
  phone: z.string().trim().min(6).max(32).optional(),
  /** Recorded as a consent event of the guest profile it links to (GUEST-004). */
  marketingConsent: z.boolean().optional(),
});
export type GuestContact = z.infer<typeof GuestContact>;

/**
 * The limits staff may override with `reservation.overbook` and a reason
 * (CAP-007); since FEAT-020 also the reservation type's day, time and zone
 * rules (register DR-139). `too-small` alone needs `table.assign` (DR-210).
 */
export const OverridableCode = z.enum([
  'outside-service',
  'arrival-cap',
  'service-cap',
  'type-day',
  'type-time',
  'type-zone',
  'service-zone',
  // DR-191 (T): a blocked table, staff only.
  'blocked',
  // DR-191 (K): an arrival date outside the type's period.
  'type-period',
  // DR-207, DR-210: a table staff choose on purpose for a party it is too small for, or no table yet for a party no
  // table is large enough for. It waives the zone's seat limit with it, for the chosen seat only.
  'too-small',
]);
export type OverridableCode = z.infer<typeof OverridableCode>;

export const OverrideRequest = z.strictObject({
  codes: z.array(OverridableCode).min(1).max(10),
  reason: z.string().trim().min(3).max(500),
});

export const DepositRequest = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('none') }),
  z.strictObject({ status: z.enum(['required', 'waived']), amount: Money, currency: z.string().regex(/^[A-Z]{3}$/) }),
]);

const Tags = z.array(z.string().trim().min(1).max(40)).max(20);
const Note = z.string().trim().min(1).max(1000);
const Occasion = z.string().trim().min(1).max(200);
const SourceDetail = z.string().regex(/^[a-z0-9_.-]{1,50}$/);

/** POST /reservations (API-CONTRACT § POST /reservations). Strict: unknown fields are refused. */
export const CreateReservationRequest = z.strictObject({
  /** Optional client id of the booking; the same id returns the same reservation (PRODUCT-DECISIONS §8). */
  requestId: z
    .string()
    .regex(/^[A-Za-z0-9._:-]{8,128}$/)
    .optional(),
  date: LocalDateString,
  time: LocalTimeOfDay,
  /** Only for a time that occurs twice on a clock-change night (ADR 0016). */
  occurrence: Occurrence.nullable().optional(),
  partySize: z.int().min(1).max(1000),
  /** Default: the stay the location's rules assign. */
  durationMinutes: z.int().min(1).max(1440).optional(),
  seat: CreateSeatChoice,
  requiredAttributes: z.array(TableAttribute).max(3).optional(),
  /** Block B19: attributes the guest would like (a preference in the optimizer score, never a restriction). */
  preferredAttributes: z.array(TableAttribute).max(3).optional(),
  holdId: z.uuid().nullable().optional(),
  channel: z.enum(['online', 'counter']),
  source: BookableSource.optional(),
  sourceDetail: SourceDetail.optional(),
  /** `request`: a booking request staff confirm later (RES-014). */
  bookingStatus: z.enum(['confirmed', 'request']).optional(),
  /** An existing guest profile; otherwise `guest` is matched or a profile is created. */
  guestId: z.uuid().optional(),
  guest: GuestContact.optional(),
  language: ReservationLanguage.optional(),
  occasion: Occasion.nullable().optional(),
  note: Note.nullable().optional(),
  tags: Tags.optional(),
  /**
   * One of the location's active types (block B29; RES-015; FEAT-003); null =
   * no type. Staff may leave it empty even when the booking page asks for one
   * (FEAT-003 P7). Never changes capacity, duration or the table (P9).
   */
  reservationTypeId: z.uuid().nullable().optional(),
  /** An offer valid for this booking (block B22a; SET-004): checked by the server; null = none. */
  offerId: z.uuid().nullable().optional(),
  deposit: DepositRequest.optional(),
  override: OverrideRequest.optional(),
  /** Block B31 (FEAT-006): optional invoice details; a set without any value stores nothing. */
  invoiceDetails: InvoiceDetailsInput.nullable().optional(),
  /**
   * DR-191 (NM): `false` = a booking re-entered from another system (the guest
   * already has its confirmation there): no confirmation, request_received or
   * reminder is planned at creation; later changes and cancellations follow the
   * normal rules. Default true. Staff only; the public request refuses it.
   */
  notifyGuest: z.boolean().optional(),
});
export type CreateReservationRequest = z.infer<typeof CreateReservationRequest>;

/** The changeable fields; anything left out stays as it is. */
export const ReservationPatch = z
  .strictObject({
    date: LocalDateString,
    time: LocalTimeOfDay,
    occurrence: Occurrence,
    partySize: z.int().min(1).max(1000),
    durationMinutes: z.int().min(1).max(1440),
    seat: SeatChoice,
    requiredAttributes: z.array(TableAttribute).max(3),
    preferredAttributes: z.array(TableAttribute).max(3),
    guestId: z.uuid().nullable(),
    guest: GuestContact.omit({ marketingConsent: true }).nullable(),
    language: ReservationLanguage,
    occasion: Occasion.nullable(),
    note: Note.nullable(),
    tags: Tags,
    sourceDetail: SourceDetail.nullable(),
    /** Block B29: an active type of the location, or null for no type; audited as `reservation.type_changed`. */
    reservationTypeId: z.uuid().nullable(),
    /** Block B22a: an offer valid for the (changed) booking; null removes it. */
    offerId: z.uuid().nullable(),
    deposit: DepositRequest,
    override: OverrideRequest,
    /**
     * Block B31 (FEAT-006): the whole set replaces the stored one; null or a set
     * without any value removes it. Audited as `reservation.invoice_details_changed`
     * with field names only.
     */
    invoiceDetails: InvoiceDetailsInput.nullable(),
    /**
     * Block B32 (FEAT-007 O2; acceptance 5): required when a change moves a
     * reservation with a live Booking Experience to another date or time —
     * keep the reward or drop it. Audited as `reservation.experience_kept` or
     * `reservation.experience_dropped`.
     */
    experienceDecision: ExperienceDecision,
  })
  .partial();

/** PATCH /reservations/{id} (API-CONTRACT § PATCH): `version` is the one last read. */
export const UpdateReservationRequest = z.strictObject({
  requestId: z
    .string()
    .regex(/^[A-Za-z0-9._:-]{8,128}$/)
    .optional(),
  version: z.int().min(1),
  patch: ReservationPatch,
});
export type UpdateReservationRequest = z.infer<typeof UpdateReservationRequest>;

/** POST /reservations/{id}/cancel — cancelling twice is one cancellation (RES-004). */
/**
 * FEAT-024 P2: POST /reservations/{id}/swap — the booking takes the table of
 * `otherId` (at a new date and time, when given) and the other booking takes
 * this one's table, in one transaction; both versions are checked.
 */
export const SwapTablesRequest = z.strictObject({
  version: z.int().min(1),
  otherId: z.uuid(),
  otherVersion: z.int().min(1),
  date: LocalDateString.optional(),
  time: LocalTimeOfDay.optional(),
});
export type SwapTablesRequest = z.infer<typeof SwapTablesRequest>;

/** ZC item 1: `late` marks a staff cancellation as a late cancellation (reservation.cancel; audited). */
export const CancelReservationRequest = z.strictObject({
  version: z.int().min(1).optional(),
  late: z.boolean().optional(),
});
export type CancelReservationRequest = z.infer<typeof CancelReservationRequest>;

/**
 * FEAT-024 P5: POST /reservations/{id}/delete — "Delete" in the editor
 * (register DR-161 e): a live reservation is cancelled (the guest gets the
 * cancellation as with Cancel) and the reservation is hidden from the day
 * lists; it and its history stay. A seated or finished visit is refused.
 */
export const DeleteReservationRequest = z.strictObject({ version: z.int().min(1).optional() });
export type DeleteReservationRequest = z.infer<typeof DeleteReservationRequest>;

/**
 * FEAT-024 P5: POST /reservations/{id}/resend-confirmation — the
 * confirmation (or "request received") queued again for a live reservation
 * that has an e-mail address or phone number.
 */
export const ResendConfirmationRequest = z.strictObject({});
export type ResendConfirmationRequest = z.infer<typeof ResendConfirmationRequest>;

/**
 * ZC item 2: POST /reservations/{id}/option — a live, expected reservation (a
 * group, typically) held "under option" until a moment before its arrival;
 * `until: null` lifts the option. The table and capacity stay held as for any
 * live reservation; an option that runs out is only shown as expired, never
 * cancelled by itself (reservation.modify; version required).
 */
export const SetReservationOptionRequest = z.strictObject({ until: Instant.nullable(), version: z.int().min(1) });
export type SetReservationOptionRequest = z.infer<typeof SetReservationOptionRequest>;

/**
 * FEAT-024 P5: GET /reservations/{id}/reminder — the reminder line of the
 * editor (prototype `herinneringVoor`). `planned`: a reminder is in the
 * message log (queued or sent); `sms`: also as a text. `daysAhead`: business
 * date minus the local date it was booked; `minDays`: the location's
 * threshold; `enabled`: the location sends reminders at all. `dueAt` (ZC
 * item 4): the stored moment of the planned or sent e-mail reminder, null when
 * none; the lead is the location's and a planned reminder keeps its moment
 * when the setting changes, so the screen never assumes 24 hours.
 */
export const ReservationReminder = z.strictObject({
  planned: z.boolean(),
  sms: z.boolean(),
  daysAhead: z.int(),
  minDays: z.int().min(0),
  enabled: z.boolean(),
  dueAt: Instant.nullable(),
});
export type ReservationReminder = z.infer<typeof ReservationReminder>;

// ---- agreements and benefits (FEAT-024 P5 part 3; register DR-161 o) ----

/** The prototype's product groups (POS_GROEPEN); the system holds no POS catalogue, so the product itself is free text. */
export const AgreementProductGroup = z.enum([
  'welcome',
  'soft_drinks',
  'beer',
  'wine',
  'coffee',
  'starters',
  'mains',
  'desserts',
]);
export type AgreementProductGroup = z.infer<typeof AgreementProductGroup>;
export const AgreementDiscountKind = z.enum(['pct_bill', 'eur_bill', 'pct_group']);
export type AgreementDiscountKind = z.infer<typeof AgreementDiscountKind>;

const agreementConditions = z.string().trim().min(1).max(160).nullable().optional();

/**
 * POST /reservations/{id}/agreements (reservation.modify): a free product
 * (group, optional name, quantity per person or per reservation), a discount
 * (% or € off the bill, or % off a product group) or another agreement (text).
 * Nothing is charged or sent to a POS; staff register the use.
 */
export const CreateAgreementRequest = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('product'),
    productGroup: AgreementProductGroup,
    productName: z.string().trim().min(1).max(80).nullable().optional(),
    quantity: z.int().min(1).max(20),
    per: z.enum(['person', 'reservation']),
    conditions: agreementConditions,
  }),
  z
    .strictObject({
      kind: z.literal('discount'),
      discountKind: AgreementDiscountKind,
      value: z.number().positive().max(500),
      discountGroup: AgreementProductGroup.nullable().optional(),
      conditions: agreementConditions,
    })
    .refine((d) => d.discountKind === 'eur_bill' || d.value <= 100, { path: ['value'], message: 'max 100%' })
    .refine((d) => (d.discountKind === 'pct_group') === (d.discountGroup != null), {
      path: ['discountGroup'],
      message: 'a group exactly for % off a product group',
    }),
  z.strictObject({
    kind: z.literal('other'),
    text: z.string().trim().min(1).max(80),
    conditions: agreementConditions,
  }),
]);
export type CreateAgreementRequest = z.infer<typeof CreateAgreementRequest>;

/**
 * One agreement. `total`: what may be used — a product's quantity (× the
 * party size per person), 1 for a discount, 0 for another agreement (nothing
 * to register). `used`: registered so far.
 */
export const ReservationAgreement = z.object({
  id: z.uuid(),
  kind: z.enum(['product', 'discount', 'other']),
  productGroup: AgreementProductGroup.nullable(),
  productName: z.string().nullable(),
  quantity: z.int().nullable(),
  per: z.enum(['person', 'reservation']).nullable(),
  discountKind: AgreementDiscountKind.nullable(),
  value: z.number().nullable(),
  discountGroup: AgreementProductGroup.nullable(),
  text: z.string().nullable(),
  conditions: z.string().nullable(),
  total: z.int(),
  used: z.int(),
  usedAt: z.iso.datetime({ offset: true }).nullable(),
  usedBy: z.string().nullable(),
  createdBy: z.string().nullable(),
  createdAt: z.iso.datetime({ offset: true }),
  version: z.int(),
});
export type ReservationAgreement = z.infer<typeof ReservationAgreement>;
export const ReservationAgreementList = z.object({ items: z.array(ReservationAgreement) });
export type ReservationAgreementList = z.infer<typeof ReservationAgreementList>;
/** POST …/agreements/{agreementId}/use (reservation.service) and …/remove (reservation.modify; only while unused). */
export const AgreementVersionRequest = z.strictObject({ version: z.int().min(1) });
export type AgreementVersionRequest = z.infer<typeof AgreementVersionRequest>;

/** POST /reservations/{id}/no-show — frees the table and records the fee, if any; nothing is charged (RES-005). */
export const NoShowRequest = z.strictObject({ version: z.int().min(1).optional() });
export type NoShowRequest = z.infer<typeof NoShowRequest>;

/** POST /reservations/{id}/restore — a cancellation or no-show back to confirmed, after the full capacity check. */
export const RestoreReservationRequest = z.strictObject({ version: z.int().min(1).optional() });
export type RestoreReservationRequest = z.infer<typeof RestoreReservationRequest>;

/**
 * POST /reservations/{id}/confirm — staff confirm a request (RES-014): the full
 * check runs without the large-party exemption; staff may name the table or
 * zone and, with reservation.overbook, override soft limits (`too-small`
 * needs `table.assign`, DR-210).
 */
export const ConfirmRequestRequest = z.strictObject({
  version: z.int().min(1).optional(),
  seat: SeatChoice.optional(),
  override: OverrideRequest.optional(),
});
export type ConfirmRequestRequest = z.infer<typeof ConfirmRequestRequest>;

/**
 * ZC item 6 (Zenchef: propose a new time on a request): staff propose another
 * arrival on the location's wall clock; the guest gets the `time_proposal`
 * message and accepts it from the manage link. A new proposal replaces the old.
 */
export const ProposeTimeRequest = z.strictObject({
  date: LocalDateString,
  time: LocalTimeOfDay,
  occurrence: Occurrence.optional(),
  version: z.int().min(1),
});
export type ProposeTimeRequest = z.infer<typeof ProposeTimeRequest>;

/** POST /reservations/{id}/visit — arrived, seated, done; back to an earlier state is allowed (RES-006). */
export const VisitRequest = z.strictObject({ visitStatus: VisitStatus, version: z.int().min(1).optional() });
export type VisitRequest = z.infer<typeof VisitRequest>;

/** POST /reservations/{id}/phase (block B22a; reservation.service): a label; never changes the visit status (DR-73 b). */
export const PhaseRequest = z.strictObject({ phaseId: z.uuid().nullable(), version: z.int().min(1) });
export type PhaseRequest = z.infer<typeof PhaseRequest>;

const MAX_RANGE_DAYS = 14;
const daysBetween = (from: string, to: string) =>
  (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;

/**
 * GET /reservations — the reservations of one business date, or (block B18,
 * the "to be assigned" work list) of a range of business dates `from`–`to`
 * (at most 14 days). `serviceId` narrows one business date to one service:
 * arrivals after midnight of a service that runs past it are included.
 */
export const ReservationQuery = z
  .strictObject({
    businessDate: LocalDateString.optional(),
    from: LocalDateString.optional(),
    to: LocalDateString.optional(),
    serviceId: z.uuid().optional(),
    status: BookingStatus.optional(),
    zone: z.uuid().optional(),
    /** Name, email or phone of the contact, or the invoice name or description (block B31); at least 2 characters. */
    q: z.string().trim().min(2).max(100).optional(),
    /** `true`: only active bookings without a table. */
    unassigned: z.enum(['true', 'false']).optional(),
    /** Block B29 (FEAT-003 C11): one type of the location, or `none` for the reservations without a type. */
    type: ReservationTypeFilter.optional(),
    /** Block B31 (FEAT-006 P5): `true` only reservations with invoice details, `false` only those without. */
    invoice: z.enum(['true', 'false']).optional(),
  })
  .refine(
    (q) =>
      q.businessDate !== undefined
        ? q.from === undefined && q.to === undefined
        : q.from !== undefined && q.to !== undefined && daysBetween(q.from, q.to) >= 0,
    { message: 'businessDate, or from and to (from ≤ to)', path: ['businessDate'] },
  )
  .refine((q) => q.from === undefined || q.to === undefined || daysBetween(q.from, q.to) < MAX_RANGE_DAYS, {
    message: `at most ${MAX_RANGE_DAYS} days`,
    path: ['to'],
  })
  .refine((q) => q.serviceId === undefined || q.businessDate !== undefined, {
    message: 'serviceId needs businessDate',
    path: ['serviceId'],
  });
export type ReservationQuery = z.infer<typeof ReservationQuery>;

/**
 * The active table assignment (block B18; ADR 0004; register DR-71): final
 * for tables chosen by staff and once the guest arrived, provisional for a
 * table the server chose for an online booking; a locked one is final and
 * is unlocked before it is moved.
 */
export const ReservationAssignment = z.object({
  id: z.uuid(),
  state: z.enum(['provisional', 'final']),
  locked: z.boolean(),
  origin: z.enum(['staff', 'engine', 'optimizer', 'import', 'pos']),
});
export type ReservationAssignment = z.infer<typeof ReservationAssignment>;

export const Reservation = z.object({
  id: z.uuid(),
  locationId: z.uuid(),
  /** The arrival on the location's wall clock, and its UTC instant (ADR 0016). */
  date: LocalDateString,
  time: LocalTimeOfDay,
  startAt: Instant,
  businessDate: LocalDateString,
  timeZone: z.string(),
  durationMinutes: z.int(),
  partySize: z.int(),
  zoneId: z.uuid(),
  /** The table or combination of the active assignment; null without a table. */
  seatId: z.uuid().nullable(),
  /** The assignment behind `seatId` (block B18); null without a table. */
  assignment: ReservationAssignment.nullable(),
  /**
   * Block B19: the table attributes asked for, stored so every re-validation
   * (a move, an optimizer plan) keeps them — wheelchair restricts, the rest is a
   * preference — and the ones the guest would like.
   */
  requiredAttributes: z.array(TableAttribute),
  preferredAttributes: z.array(TableAttribute),
  bookingStatus: BookingStatus,
  visitStatus: VisitStatus,
  arrivedAt: Instant.nullable(),
  seatedAt: Instant.nullable(),
  leftAt: Instant.nullable(),
  channel: z.enum(['online', 'counter']),
  source: ReservationSource,
  sourceDetail: z.string().nullable(),
  /** DR-191 (NM): created with `notifyGuest: false` (transferred): no confirmation was sent at creation. */
  transferred: z.boolean(),
  guestId: z.uuid().nullable(),
  /**
   * DR-191 (BG): the linked guest is blocked now (its own profile or one merged
   * into it). Staff only: never on a public answer. An online booking by a
   * blocked guest is stored as a request without a table.
   */
  guestBlocked: z.boolean(),
  guest: z
    .object({
      name: z.string(),
      email: z.string().nullable(),
      phone: z.string().nullable(),
      /** FEAT-023 (DR-160 b): the name in parts, when it was given so (always sent; optional for older readers). */
      salutation: Salutation.nullable().optional(),
      firstName: z.string().nullable().optional(),
      lastName: z.string().nullable().optional(),
      companyName: z.string().nullable().optional(),
    })
    .nullable(),
  language: ReservationLanguage,
  occasion: z.string().nullable(),
  note: z.string().nullable(),
  tags: z.array(z.string()),
  reservationTypeId: z.uuid().nullable(),
  /** Block B22a: the offer booked (SET-004) and the phase staff set (SET-006; a label, DR-73 b). */
  offerId: z.uuid().nullable(),
  /** FEAT-024 P2: the offer's name for the time-matrix block (optional for older readers). */
  offerName: z.string().nullable().optional(),
  phaseId: z.uuid().nullable(),
  deposit: z.object({
    status: z.enum(['none', 'required', 'waived']),
    amount: z.string().nullable(),
    currency: z.string().nullable(),
  }),
  noShowAt: Instant.nullable(),
  noShowFee: z.object({ amount: z.string(), currency: z.string() }).nullable(),
  /** Block B31 (FEAT-006): the invoice details, or null when none are recorded. Never on public pages or in e-mails. */
  invoiceDetails: InvoiceDetails.nullable(),
  /** Block B31 (FEAT-006 § 6, FEAT-004 § 6): the flag and the attachment count behind the paperclip. */
  hasInvoiceDetails: z.boolean(),
  attachmentCount: z.int().min(0),
  /**
   * Block B32 (FEAT-007 P2, § 6.1): the frozen Booking Experience agreement with
   * its redemptions, or null. Bookings from the booking page only (O3).
   */
  experience: ReservationExperience.nullable(),
  /** A live agreement (not dropped): the gift icon. */
  hasExperience: z.boolean(),
  /** A live agreement with nothing left to issue: the icon is muted. */
  experienceIssued: z.boolean(),
  version: z.int(),
  createdAt: Instant,
  updatedAt: Instant,
  cancelledAt: Instant.nullable(),
  /** ZC item 2: "under option" until this moment, or null. Always sent by the server; optional for older clients. */
  optionUntil: Instant.nullable().optional(),
  /**
   * ZC item 1: the guest cancelled online after the free-cancellation deadline ("late cancellation").
   * Only true on a cancelled reservation. Always sent by the server; optional for older clients.
   */
  cancelledLate: z.boolean().optional(),
  /** ZC item 6: the time staff proposed for this request, or null. Optional for older clients. */
  proposal: z.object({ date: LocalDateString, time: LocalTimeOfDay, startAt: Instant }).nullable().optional(),
});
export type Reservation = z.infer<typeof Reservation>;

/** The answer to a create or change: the reservation, and the limits an override waived. */
export const ReservationResult = z.object({
  reservation: Reservation,
  overridden: z.array(OverridableCode),
  /** How the contact was linked to a guest profile (GUEST-001): conflicts are left for a person. */
  guestLink: z.enum(['given', 'matched', 'created', 'unlinked', 'none']).optional(),
});
export type ReservationResult = z.infer<typeof ReservationResult>;

export const SwapTablesResult = z.object({ moved: Reservation, other: Reservation });
export type SwapTablesResult = z.infer<typeof SwapTablesResult>;

export const ReservationList = z.object({ items: z.array(Reservation) });
export type ReservationList = z.infer<typeof ReservationList>;
