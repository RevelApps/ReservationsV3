import { resolveLocal, toLocal, type Occurrence } from '@guestit/backend';
import { sql, type Transaction } from 'kysely';
import { ApiError, type ErrorDetail } from '../../common/api-error';
import type { DB } from '../../database/db.generated';
import type { InvoiceDetails, ReservationExperience, TableAttribute, Locale } from '@guestit/contracts';
import { SUPPORTED_LOCALES } from '@guestit/contracts';
import { agreementJson, toAgreement } from '../experiences/experience-records';
import { guestBlockedSql } from '../guests/guest-records';
import { BUILT_IN_DEFAULTS, resolve } from '../settings/settings-records';
import type { BookingStatus, VisitStatus } from './reservation-transitions';

/**
 * Reading reservations and the location's reservation settings (block B13).
 * The seat is never a reservation column: it is the active table assignment
 * (ADR 0004). Money amounts stay decimal strings ("20.00"); nothing is ever
 * charged (decision B19).
 */

export type Source = 'widget' | 'google' | 'thefork' | 'phone' | 'walkin' | 'manual';
/** A stored reservation's source: also `import`, which only an import commit sets (block B25). */
export type StoredSource = Source | 'import';
export type Language = Locale;

export type DepositInput =
  { status: 'none' } | { status: 'required' | 'waived'; amount: string | number; currency: string };

export interface Deposit {
  status: 'none' | 'required' | 'waived';
  amount: string | null;
  currency: string | null;
}

export interface Reservation {
  id: string;
  locationId: string;
  startAt: string;
  /** The arrival on the location's wall clock. */
  date: string;
  time: string;
  businessDate: string;
  timeZone: string;
  durationMinutes: number;
  partySize: number;
  zoneId: string;
  /** The table or combination of the active assignment, or null without a table. */
  seatId: string | null;
  /** The active assignment behind `seatId` (block B18; register DR-71); null without a table. */
  assignment: {
    id: string;
    state: 'provisional' | 'final';
    locked: boolean;
    origin: 'staff' | 'engine' | 'optimizer' | 'import' | 'pos';
  } | null;
  /** Block B19: the table attributes asked for (wheelchair restricts every re-validation) and the ones wished for. */
  requiredAttributes: TableAttribute[];
  preferredAttributes: TableAttribute[];
  bookingStatus: BookingStatus;
  visitStatus: VisitStatus;
  arrivedAt: string | null;
  seatedAt: string | null;
  leftAt: string | null;
  channel: 'online' | 'counter';
  source: StoredSource;
  sourceDetail: string | null;
  /** DR-191 (NM): created without the guest confirmation (transferred from another system). */
  transferred: boolean;
  guestId: string | null;
  /**
   * DR-191 (BG): the linked guest counts as blocked now (its canonical profile
   * or a profile merged into it); derived on every read, staff only.
   */
  guestBlocked: boolean;
  /** The contact as the booker gave it (block B15). */
  guest: {
    name: string;
    email: string | null;
    phone: string | null;
    /** FEAT-023 (DR-160 b): the name in parts, when it was given so. */
    salutation: 'mr' | 'mrs' | 'family' | 'company' | null;
    firstName: string | null;
    lastName: string | null;
    companyName: string | null;
  } | null;
  language: Language;
  occasion: string | null;
  note: string | null;
  tags: string[];
  reservationTypeId: string | null;
  /** The offer booked with it (block B22a; SET-004). */
  offerId: string | null;
  /** Where the visit is, as a label (block B22a; SET-006; DR-73 b): never changes the visit status. */
  phaseId: string | null;
  deposit: Deposit;
  noShowAt: string | null;
  noShowFee: { amount: string; currency: string } | null;
  /** Block B31 (FEAT-006): the invoice details, or null; never shown on public pages or in e-mails. */
  invoiceDetails: InvoiceDetails | null;
  hasInvoiceDetails: boolean;
  /** FEAT-024 P2: the booked offer's name, or null. */
  offerName: string | null;
  /** Block B31 (FEAT-004): the attachments that are neither deleted nor purged. */
  attachmentCount: number;
  /** Block B32 (FEAT-007 P2): the frozen Booking Experience agreement with its redemptions, or null. */
  experience: ReservationExperience | null;
  /** A live (not dropped) agreement: the gift icon. */
  hasExperience: boolean;
  /** A live agreement with nothing left to issue: the muted icon. */
  experienceIssued: boolean;
  requestId: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  cancelledAt: string | null;
  /** ZC item 2: under option until this instant, or null. */
  optionUntil: string | null;
  /** ZC item 1: cancelled online after the free-cancellation deadline. */
  cancelledLate: boolean;
  /** ZC item 6: the arrival staff proposed for this request, on the location's wall clock; null without one. */
  proposal: { date: string; time: string; startAt: string } | null;
}

const iso = (value: Date | string | null) => (value === null ? null : new Date(value).toISOString());

export async function loadReservation(
  trx: Transaction<DB>,
  locationId: string,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<Reservation | null> {
  let query = reservationRows(trx, locationId).where('r.id', '=', id);
  if (options.forUpdate) query = query.forUpdate();
  const row = await query.executeTakeFirst();
  if (!row) return null;
  const seat = await activeAssignments(trx, locationId).where('reservation_id', '=', id).executeTakeFirst();
  return toReservation(row, locationId, seat);
}

/**
 * Many reservations in two queries, in the order of `ids` (block B18: the
 * work list and the day list read up to 1,000 at once).
 */
export async function loadReservations(
  trx: Transaction<DB>,
  locationId: string,
  ids: string[],
): Promise<Reservation[]> {
  if (ids.length === 0) return [];
  const [rows, seats] = await Promise.all([
    reservationRows(trx, locationId).where('r.id', 'in', ids).execute(),
    activeAssignments(trx, locationId).where('reservation_id', 'in', ids).execute(),
  ]);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const seatOf = new Map(seats.map((seat) => [seat.reservation_id, seat]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    return row ? [toReservation(row, locationId, seatOf.get(id))] : [];
  });
}

function reservationRows(trx: Transaction<DB>, locationId: string) {
  return (
    trx
      .selectFrom('reservation as r')
      .selectAll('r')
      .select(sql<string>`to_char(r.business_date, 'YYYY-MM-DD')`.as('business_day'))
      // Block B31: scalar subqueries rather than joins, so FOR UPDATE still locks only the reservation.
      .select(
        sql<InvoiceDetails | null>`(SELECT jsonb_build_object(
        'name', i.name, 'address', i.address, 'email', i.email, 'attn', i.attn,
        'vatNumber', i.vat_number, 'kvkNumber', i.kvk_number, 'description', i.description)
        FROM reservation_invoice_details i WHERE i.reservation_id = r.id AND i.location_id = r.location_id)`.as(
          'invoice',
        ),
      )
      .select(
        sql<number>`(SELECT count(*)::int FROM reservation_attachment a
        WHERE a.reservation_id = r.id AND a.location_id = r.location_id
          AND a.deleted_at IS NULL AND a.purged_at IS NULL)`.as('attachment_count'),
      )
      // FEAT-024 P2: the booked offer's name for the matrix block (offers themselves need settings.modify).
      .select(
        sql<string | null>`(SELECT o.name FROM offer o
        WHERE o.id = r.offer_id AND o.organisation_id = r.organisation_id)`.as('offer_name'),
      )
      // Block B32: the frozen agreement and its redemptions.
      .select(agreementJson.as('agreement'))
      // DR-191 (BG): the guest's current block, through merges (one definition in guest-records.ts).
      .select(guestBlockedSql(sql`r.guest_id`, sql`r.organisation_id`).as('guest_blocked'))
      .where('r.location_id', '=', locationId)
  );
}

function activeAssignments(trx: Transaction<DB>, locationId: string) {
  return trx
    .selectFrom('table_assignment')
    .select(['id', 'reservation_id', 'table_id', 'combination_id', 'state', 'locked', 'origin'])
    .where('location_id', '=', locationId)
    .where('active', '=', true);
}

type ReservationRow = Awaited<ReturnType<ReturnType<typeof reservationRows>['executeTakeFirstOrThrow']>>;
type AssignmentRow = Awaited<ReturnType<ReturnType<typeof activeAssignments>['executeTakeFirstOrThrow']>>;

function toReservation(row: ReservationRow, locationId: string, seat: AssignmentRow | undefined): Reservation {
  const start = new Date(row.start_at);
  const local = toLocal(start, row.time_zone);
  const experience = toAgreement(row.agreement, row.party_size);
  return {
    id: row.id,
    locationId,
    startAt: start.toISOString(),
    date: local.date,
    time: local.time,
    businessDate: row.business_day,
    timeZone: row.time_zone,
    durationMinutes: row.duration_min,
    partySize: row.party_size,
    zoneId: row.zone_id,
    seatId: seat?.table_id ?? seat?.combination_id ?? null,
    assignment: seat
      ? {
          id: seat.id,
          state: seat.state as 'provisional' | 'final',
          locked: seat.locked,
          origin: seat.origin as NonNullable<Reservation['assignment']>['origin'],
        }
      : null,
    requiredAttributes: row.required_attributes as TableAttribute[],
    preferredAttributes: row.preferred_attributes as TableAttribute[],
    bookingStatus: row.booking_status as BookingStatus,
    visitStatus: row.visit_status as VisitStatus,
    arrivedAt: iso(row.arrived_at),
    seatedAt: iso(row.seated_at),
    leftAt: iso(row.left_at),
    channel: row.channel as Reservation['channel'],
    source: row.source as StoredSource,
    sourceDetail: row.source_detail,
    transferred: row.transferred,
    guestId: row.guest_id,
    guestBlocked: row.guest_blocked === true,
    guest:
      row.guest_name === null
        ? null
        : {
            name: row.guest_name,
            email: row.guest_email,
            phone: row.guest_phone,
            salutation: (row.guest_salutation as 'mr' | 'mrs' | 'family' | 'company' | null) ?? null,
            firstName: row.guest_first_name ?? null,
            lastName: row.guest_last_name ?? null,
            companyName: row.guest_company_name ?? null,
          },
    language: row.language as Language,
    occasion: row.occasion,
    note: row.note,
    tags: row.tags,
    reservationTypeId: row.reservation_type_id,
    offerId: row.offer_id,
    offerName: row.offer_name ?? null,
    phaseId: row.phase_id,
    deposit: {
      status: row.deposit_status as Deposit['status'],
      amount: row.deposit_amount === null ? null : String(row.deposit_amount),
      currency: row.deposit_currency,
    },
    noShowAt: iso(row.no_show_at),
    noShowFee:
      row.no_show_fee === null ? null : { amount: String(row.no_show_fee), currency: row.no_show_fee_currency! },
    invoiceDetails: row.invoice,
    hasInvoiceDetails: row.invoice !== null,
    attachmentCount: row.attachment_count,
    experience,
    hasExperience: experience?.status === 'active',
    experienceIssued: experience?.status === 'active' && experience.open === 0,
    requestId: row.request_id,
    version: row.version,
    createdAt: iso(row.created_at)!,
    updatedAt: iso(row.updated_at)!,
    cancelledAt: iso(row.cancelled_at),
    optionUntil: iso(row.option_until),
    cancelledLate: row.cancelled_late,
    proposal: proposalOf(row.proposed_start_at, row.time_zone),
  };
}

function proposalOf(at: Date | string | null, zone: string): Reservation['proposal'] {
  if (at === null) return null;
  const start = new Date(at);
  const local = toLocal(start, zone);
  return { date: local.date, time: local.time, startAt: start.toISOString() };
}

/** The seat a cancelled or no-show reservation last had, to try again on restore. */
export async function lastSeat(trx: Transaction<DB>, locationId: string, id: string): Promise<string | null> {
  const row = await trx
    .selectFrom('table_assignment')
    .select(['table_id', 'combination_id'])
    .where('location_id', '=', locationId)
    .where('reservation_id', '=', id)
    .orderBy('created_at', 'desc')
    .limit(1)
    .executeTakeFirst();
  return row ? (row.table_id ?? row.combination_id) : null;
}

/** Which reading of the stored arrival's wall-clock time it is, so re-resolving it never asks (ADR 0016). */
export function occurrenceOf(start: Date, timeZone: string): Occurrence | undefined {
  const local = toLocal(start, timeZone);
  const resolution = resolveLocal(local.date, local.time, timeZone);
  if (resolution.kind !== 'ambiguous') return undefined;
  return resolution.options.find((option) => option.instant.getTime() === start.getTime())?.occurrence;
}

// ---- settings (register DR-62) ----

export interface ReservationSettings {
  onlineMaxParty: number;
  groupRequestsEnabled: boolean;
  noShowFeePerGuest: string | null;
  noShowFeeCurrency: string | null;
  /** Online only: minimum minutes of notice before an arrival (block B14; register DR-65). */
  leadMinutes: number;
  /** Online only: days after the location's today that online booking is open (block B14; register DR-65). */
  horizonDays: number;
  /** Guests cancel free of charge up to and including exactly this many hours before arrival (RES-013; block B15). */
  cancelHours: number;
  /** ZC item 1: guests may still cancel online after cancelHours; the cancellation is marked late. */
  lateCancelOnline: boolean;
  /** ZC item 3: guests change online up to this many hours before arrival; null = the same as cancelHours. */
  changeHours: number | null;
  /** The waitlist (block B17; DR-68): on or off, the quoted wait (null = not mentioned), minutes to answer an offer. */
  waitlistEnabled: boolean;
  waitlistQuotedMinutes: number | null;
  waitlistAnswerMinutes: number;
  /** ZC item 7: the most open waitlist entries per business date; null = no limit. */
  waitlistMaxParties: number | null;
  /** Walk-ins can be registered (block B18; DR-71 d). */
  walkinsEnabled: boolean;
  /** A deposit from this party size, per guest (block B22a; SET-007): shown to the guest, never charged (decision B19). */
  deposit: { fromParty: number; perGuest: string; currency: string } | null;
  /** Messages to guests (block B22b; DR-74 d, e). */
  smsEnabled: boolean;
  reminderEnabled: boolean;
  reminderMinDays: 0 | 1 | 2 | 3 | 7;
  /** ZC item 4: the reminder goes this many hours before arrival (default 24). */
  reminderHours: number;
  cancellationEmailEnabled: boolean;
  waitlistOfferEmailEnabled: boolean;
}

export const DEFAULT_RESERVATION_SETTINGS: ReservationSettings = {
  onlineMaxParty: 10,
  groupRequestsEnabled: true,
  noShowFeePerGuest: null,
  noShowFeeCurrency: null,
  leadMinutes: 60,
  horizonDays: 90,
  cancelHours: 24,
  lateCancelOnline: false,
  changeHours: null,
  waitlistEnabled: true,
  waitlistQuotedMinutes: null,
  waitlistAnswerMinutes: 15,
  waitlistMaxParties: null,
  walkinsEnabled: true,
  deposit: null,
  smsEnabled: false,
  reminderEnabled: true,
  reminderMinDays: 2,
  reminderHours: 24,
  cancellationEmailEnabled: true,
  waitlistOfferEmailEnabled: true,
};

/**
 * The location's effective reservation settings. Lead, horizon, the online
 * maximum party and the cancellation window inherit from HQ (block B22a;
 * DR-72 b): resolved once, in settings-records.ts.
 */
const HOUR_MS = 3_600_000;

/**
 * ZC item 3 (Codex): the guest's free-cancellation deadline online: cancelHours
 * before arrival, but never later than a deadline that had already passed when
 * the guest moved the booking (reservation.guest_cancel_until), so a late move
 * does not reopen free cancellation.
 */
export function guestCancelDeadline(startAt: string | Date, cancelHours: number, kept: Date | string | null): Date {
  const counted = new Date(new Date(startAt).getTime() - cancelHours * HOUR_MS);
  if (kept === null) return counted;
  const stays = new Date(kept);
  return stays.getTime() < counted.getTime() ? stays : counted;
}

/** ZC item 3 (Codex): the deadline kept at a late guest move; null = none. */
export async function keptGuestCancelUntil(trx: Transaction<DB>, locationId: string, id: string): Promise<Date | null> {
  const row = await trx
    .selectFrom('reservation')
    .select('guest_cancel_until')
    .where('location_id', '=', locationId)
    .where('id', '=', id)
    .executeTakeFirst();
  return row?.guest_cancel_until ? new Date(row.guest_cancel_until) : null;
}

export async function loadReservationSettings(trx: Transaction<DB>, locationId: string): Promise<ReservationSettings> {
  const row = await trx
    .selectFrom('location as l')
    .leftJoin('location_reservation_settings as s', 's.location_id', 'l.id')
    .leftJoin('organisation_settings as o', 'o.organisation_id', 'l.organisation_id')
    .select([
      's.online_max_party',
      's.group_requests_enabled',
      's.no_show_fee_per_guest',
      's.no_show_fee_currency',
      's.lead_minutes',
      's.horizon_days',
      's.cancel_hours',
      's.late_cancel_online',
      's.change_hours',
      's.waitlist_enabled',
      's.waitlist_quoted_minutes',
      's.waitlist_answer_minutes',
      's.waitlist_max_parties',
      's.walkins_enabled',
      's.deposit_from_party',
      's.deposit_per_guest',
      's.deposit_currency',
      's.reminder_enabled',
      's.reminder_min_days',
      's.reminder_hours',
      's.cancellation_email_enabled',
      's.waitlist_offer_email_enabled',
      'l.sms_enabled',
      'o.lead_minutes as hq_lead_minutes',
      'o.horizon_days as hq_horizon_days',
      'o.online_max_party as hq_online_max_party',
      'o.cancel_hours as hq_cancel_hours',
    ])
    .where('l.id', '=', locationId)
    .executeTakeFirst();
  const hq = BUILT_IN_DEFAULTS;
  const d = DEFAULT_RESERVATION_SETTINGS;
  return {
    onlineMaxParty: resolve(row?.online_max_party, row?.hq_online_max_party ?? hq.onlineMaxParty).value,
    groupRequestsEnabled: row?.group_requests_enabled ?? d.groupRequestsEnabled,
    noShowFeePerGuest:
      row?.no_show_fee_per_guest === null || row?.no_show_fee_per_guest === undefined
        ? null
        : String(row.no_show_fee_per_guest),
    noShowFeeCurrency: row?.no_show_fee_currency ?? null,
    leadMinutes: resolve(row?.lead_minutes, row?.hq_lead_minutes ?? hq.leadMinutes).value,
    horizonDays: resolve(row?.horizon_days, row?.hq_horizon_days ?? hq.horizonDays).value,
    cancelHours: resolve(row?.cancel_hours, row?.hq_cancel_hours ?? hq.cancelHours).value,
    lateCancelOnline: row?.late_cancel_online ?? d.lateCancelOnline,
    changeHours: row?.change_hours ?? null,
    waitlistEnabled: row?.waitlist_enabled ?? d.waitlistEnabled,
    waitlistQuotedMinutes: row?.waitlist_quoted_minutes ?? null,
    waitlistAnswerMinutes: row?.waitlist_answer_minutes ?? d.waitlistAnswerMinutes,
    waitlistMaxParties: row?.waitlist_max_parties ?? null,
    walkinsEnabled: row?.walkins_enabled ?? d.walkinsEnabled,
    deposit:
      row?.deposit_from_party != null && row.deposit_per_guest != null && row.deposit_currency != null
        ? { fromParty: row.deposit_from_party, perGuest: String(row.deposit_per_guest), currency: row.deposit_currency }
        : null,
    smsEnabled: row?.sms_enabled ?? d.smsEnabled,
    reminderEnabled: row?.reminder_enabled ?? d.reminderEnabled,
    reminderMinDays: (row?.reminder_min_days ?? d.reminderMinDays) as ReservationSettings['reminderMinDays'],
    reminderHours: row?.reminder_hours ?? d.reminderHours,
    cancellationEmailEnabled: row?.cancellation_email_enabled ?? d.cancellationEmailEnabled,
    waitlistOfferEmailEnabled: row?.waitlist_offer_email_enabled ?? d.waitlistOfferEmailEnabled,
  };
}

/** The no-show fee (RES-005): the fee per guest times the party size, in cents to stay exact; null when off. */
export function noShowFeeFor(
  settings: ReservationSettings,
  partySize: number,
): { amount: string; currency: string; basis: string } | null {
  if (settings.noShowFeePerGuest === null || settings.noShowFeeCurrency === null) return null;
  const cents = Math.round(Number(settings.noShowFeePerGuest) * 100) * partySize;
  return {
    amount: (cents / 100).toFixed(2),
    currency: settings.noShowFeeCurrency,
    basis: `${settings.noShowFeePerGuest} ${settings.noShowFeeCurrency} per guest × ${partySize}`,
  };
}

// ---- field checks the database repeats ----

export interface DetailFields {
  occasion?: string | null;
  sourceDetail?: string | null;
  language?: string;
  deposit?: DepositInput;
}

const AMOUNT = /^\d{1,8}(\.\d{1,2})?$/;

/** Validates the reservation's own fields; the database constraints are the second lock. */
export function checkDetails(fields: DetailFields): void {
  const details: ErrorDetail[] = [];
  if (fields.occasion !== undefined && fields.occasion !== null) {
    const occasion = fields.occasion.trim();
    if (occasion.length === 0 || occasion.length > 200) details.push({ field: 'occasion', code: 'length' });
  }
  if (
    fields.sourceDetail !== undefined &&
    fields.sourceDetail !== null &&
    !/^[a-z0-9_.-]{1,50}$/.test(fields.sourceDetail)
  ) {
    details.push({ field: 'sourceDetail', code: 'format' });
  }
  if (fields.language !== undefined && !(SUPPORTED_LOCALES as readonly string[]).includes(fields.language)) {
    details.push({ field: 'language', code: 'unsupported' });
  }
  const deposit = fields.deposit;
  if (deposit && deposit.status !== 'none') {
    const amount = String(deposit.amount);
    if (!AMOUNT.test(amount) || Number(amount) <= 0) details.push({ field: 'deposit.amount', code: 'invalid' });
    if (!/^[A-Z]{3}$/.test(deposit.currency)) details.push({ field: 'deposit.currency', code: 'invalid' });
  }
  if (details.length > 0) throw ApiError.validation(details);
}

/** The deposit columns (decision B19): recorded as required or waived, never charged. */
export function depositColumns(deposit: DepositInput) {
  if (deposit.status === 'none') {
    return { deposit_status: 'none', deposit_required: false, deposit_amount: null, deposit_currency: null } as const;
  }
  return {
    deposit_status: deposit.status,
    deposit_required: true,
    deposit_amount: String(deposit.amount),
    deposit_currency: deposit.currency,
  } as const;
}
