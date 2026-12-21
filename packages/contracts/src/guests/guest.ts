import { z } from 'zod';
import { Locale } from '../common/locale.ts';
import { Salutation } from '../common/salutation.ts';
import { InvoiceDetails } from '../reservations/invoice-details.ts';
import { CountryCode } from '../tenancy/location.ts';
import { Allergen } from './allergens.ts';

/**
 * Guests (block B08; GUEST-001..004, HQ-005; docs/database/DATA-MODEL.md
 * § Guest; register DR-26, DR-52, DR-53). Guests belong to the organisation and
 * are recognised in every location; notes and counts for one location live in
 * the location data. Routes (all perLocation: a grant at any location of the
 * organisation reaches its guests; location data is shown only for the
 * locations the caller reaches):
 *   GET  /orgs/{orgId}/guests                              guest.read (search)
 *   GET  /orgs/{orgId}/guests/{guestId}                    guest.read
 *   POST /orgs/{orgId}/guests                              guest.modify
 *   PUT  /orgs/{orgId}/guests/{guestId}                    guest.modify (with version)
 *   PUT  /orgs/{orgId}/guests/{guestId}/invoice-details    guest.modify (with version; block B31)
 *   POST /orgs/{orgId}/guests/{guestId}/consent-events     guest.modify (append-only)
 *   POST /orgs/{orgId}/guests/{guestId}/merge              guest.merge (reason required)
 *   POST /orgs/{orgId}/guest-merges/{mergeId}/undo         guest.merge (reason required)
 *   POST /orgs/{orgId}/guests/{guestId}/export             guest.export (reason required)
 * A guest of another organisation answers 404, never 403.
 */

const Instant = z.iso.datetime({ offset: true });

const trimmed = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((value) => value === value.trim(), 'no leading or trailing spaces');

export const GuestLanguage = Locale;
export const ConsentKind = z.enum(['marketing', 'sms']);
export type ConsentKind = z.infer<typeof ConsentKind>;
/**
 * The kinds in the consent history (the data export): also `marketing_sms`, the withdrawal of marketing SMS
 * only that the SMS opt-out link records (FEAT-026; DR-176, product owner 2026-12-12). Staff record only the two above.
 */
export const ConsentHistoryKind = z.enum(['marketing', 'sms', 'marketing_sms', 'review_email', 'review_sms']);
export type ConsentHistoryKind = z.infer<typeof ConsentHistoryKind>;
export const ConsentSource = z.enum(['staff', 'booking', 'import', 'guest']);
/**
 * The sources in the consent history (the data export): also `unsubscribe`, the opt-out a guest gives through
 * the link in a campaign e-mail or SMS (FEAT-026; DR-176), and `import_rollback`, the withdrawal the rollback of
 * an import writes for the consent that import recorded (DR-187), and `contact_changed`, the withdrawal of the
 * consent of a channel whose email address or phone number staff changed (DR-194 (j)). Staff record only the
 * sources above.
 */
export const ConsentHistorySource = z.enum([
  'staff',
  'booking',
  'import',
  'guest',
  'unsubscribe',
  'import_rollback',
  'contact_changed',
]);
export type ConsentHistorySource = z.infer<typeof ConsentHistorySource>;

/** A reason for a merge, an undo or an export: stored in the audit (decision B21 audit rules). */
export const AuditReason = z
  .string()
  .min(3)
  .max(500)
  .refine((value) => value === value.trim(), 'no leading or trailing spaces');

/**
 * A phone number as typed. The server normalises it to E.164 with the
 * organisation's country as the default region and refuses an invalid number
 * (422, code invalid_phone).
 */
export const PhoneInput = z.string().min(3).max(40);

const Tags = z.array(trimmed(40)).max(50);

/** Days in each month of a birthday; February has 29 (a birthday has no year). */
export const BIRTHDAY_MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;
/** Whether day and month form a birthday (29 February allowed). */
export const isBirthday = (month: number, day: number): boolean =>
  Number.isInteger(month) &&
  Number.isInteger(day) &&
  month >= 1 &&
  month <= 12 &&
  day >= 1 &&
  day <= BIRTHDAY_MONTH_DAYS[month - 1]!;

/** DR-189 (part 2): a birthday as day and month only; the year is never stored, so no age either. */
export const Birthday = z
  .object({ month: z.int().min(1).max(12), day: z.int().min(1).max(31) })
  .refine((value) => isBirthday(value.month, value.day), { message: 'No such day in that month.', path: ['day'] });
export type Birthday = z.infer<typeof Birthday>;

const GuestFields = {
  name: trimmed(200),
  /**
   * DR-189 (FEAT-023 columns): the salutation and the name in parts, beside
   * the full name. Omitted on a PUT keeps the stored value (older clients);
   * only an explicit null clears it.
   */
  salutation: Salutation.nullable().optional(),
  firstName: trimmed(100).nullable().optional(),
  lastName: trimmed(200).nullable().optional(),
  companyName: trimmed(200).nullable().optional(),
  /** DR-189 (part 2): as the parts above, omitted keeps and null clears. */
  country: CountryCode.nullable().optional(),
  birthday: Birthday.nullable().optional(),
  email: z.email().max(254).nullable().optional(),
  phone: PhoneInput.nullable().optional(),
  language: GuestLanguage.nullable().optional(),
  tags: Tags.optional(),
  notes: z.string().max(4000).nullable().optional(),
  blocked: z.boolean().optional(),
};

/** POST body. Strict: an id, organisationId or version in the body is refused. */
export const CreateGuestRequest = z.strictObject(GuestFields);
export type CreateGuestRequest = z.infer<typeof CreateGuestRequest>;

/** PUT body: the full set of editable fields plus the version last read. */
export const UpdateGuestRequest = z.strictObject({ ...GuestFields, version: z.int().min(1) });
export type UpdateGuestRequest = z.infer<typeof UpdateGuestRequest>;

export const ConsentState = z.object({
  kind: ConsentKind,
  granted: z.boolean(),
  /** When the deciding event happened; null when no event exists (not granted). */
  since: Instant.nullable(),
});
export type ConsentState = z.infer<typeof ConsentState>;

/**
 * DR-194: consent to review requests, separate from marketing consent:
 * `review_email` (a review request by e-mail; a withdrawal stops it) and
 * `review_sms` (stored only). Recorded by an import; read-only on the profile.
 */
export const ReviewConsentKind = z.enum(['review_email', 'review_sms']);
export type ReviewConsentKind = z.infer<typeof ReviewConsentKind>;
export const ReviewConsentState = z.object({
  kind: ReviewConsentKind,
  granted: z.boolean(),
  /** When the deciding event happened; null when no event exists (not recorded). */
  since: Instant.nullable(),
});
export type ReviewConsentState = z.infer<typeof ReviewConsentState>;

/**
 * DR-194 (FEAT-029, DR-181): a guest's allergies — health data. Only in the
 * guest detail (GET /guests/{guestId}, `guest.read`); never in a summary,
 * list or search. `confirmedAt` null: from an import, not checked with the guest.
 */
export const GuestAllergy = z.object({
  allergens: z.array(Allergen),
  text: z.string().nullable(),
  source: z.enum(['import', 'staff']),
  confirmedAt: Instant.nullable(),
});
export type GuestAllergy = z.infer<typeof GuestAllergy>;

export const GuestLocationData = z.object({
  locationId: z.uuid(),
  notes: z.string().nullable(),
  tags: z.array(z.string()),
  visits: z.int(),
  noShows: z.int(),
  /** DR-194: the source system's own booking count here and its no-show flag, as imported; never ours. */
  importedBookings: z.int().min(0).nullable().optional(),
  importedNoShow: z.boolean().nullable().optional(),
  /** DR-194: the system they came from (e.g. `zenchef`). */
  importedSource: z.string().nullable().optional(),
  /** ZC item 1: late cancellations at this location. Staff only; optional for older clients. */
  lateCancellations: z.int().min(0).optional(),
});
export type GuestLocationData = z.infer<typeof GuestLocationData>;

/** live: in use · merged: merged into `mergedIntoId` · anonymised: retention ran (decision B9). */
export const GuestStatus = z.enum(['live', 'merged', 'anonymised', 'archived']);

export const GuestSummary = z.object({
  id: z.uuid(),
  name: z.string().nullable(),
  email: z.string().nullable(),
  /** E.164. */
  phone: z.string().nullable(),
  /** The phone is held by more than N live guests (default 3) and is no strong signal (DR-26). */
  phoneShared: z.boolean(),
  blocked: z.boolean(),
  tags: z.array(z.string()),
});
export type GuestSummary = z.infer<typeof GuestSummary>;

export const Guest = GuestSummary.extend({
  organisationId: z.uuid(),
  /** DR-189: the FEAT-023 name parts; optional so answers of older servers still parse. */
  salutation: Salutation.nullable().optional(),
  firstName: z.string().nullable().optional(),
  lastName: z.string().nullable().optional(),
  companyName: z.string().nullable().optional(),
  /** DR-189 (part 2): country and birthday (day and month only); optional for older servers. */
  country: z.string().nullable().optional(),
  birthday: z.object({ month: z.int(), day: z.int() }).nullable().optional(),
  language: GuestLanguage.nullable(),
  notes: z.string().nullable(),
  /**
   * Block B31 (FEAT-006 P4; DR-93): invoice details saved on the profile for a
   * one-tap fill on this guest's later reservations; changed only through
   * PUT /guests/{guestId}/invoice-details.
   */
  invoiceDetails: InvoiceDetails.nullable(),
  status: GuestStatus,
  mergedIntoId: z.uuid().nullable(),
  consent: z.array(ConsentState),
  /** Only the locations the caller reaches. */
  locations: z.array(GuestLocationData),
  lastActivityAt: Instant,
  /** DR-194: customer since, from an imported guest export; optional for older servers. */
  customerSince: Instant.nullable().optional(),
  /** DR-194: review-request consent (read-only); optional for older servers. */
  reviewConsent: z.array(ReviewConsentState).optional(),
  /** DR-194: allergies of the guest and of profiles merged into it; detail only. */
  allergies: z.array(GuestAllergy).optional(),
  version: z.int().min(1),
  createdAt: Instant,
  updatedAt: Instant,
});
export type Guest = z.infer<typeof Guest>;

export const GUEST_PAGE_DEFAULT = 25;
export const GUEST_PAGE_MAX = 100;

/**
 * Search: `q` (2–100 characters) matches part of the name, the start of the
 * email, or — when it looks like a phone number — digits of the phone number. Without `q`: all live guests by name.
 * Never matches anonymised or merged profiles.
 */
export const GuestQuery = z.strictObject({
  q: z.string().trim().min(2).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(GUEST_PAGE_MAX).optional(),
  cursor: z.string().min(1).max(400).optional(),
  /**
   * FEAT-024 P6: a location in the caller's reach; each item then carries
   * `here` (visits, no-shows and the last visit there). Out of reach: 404.
   */
  locationId: z.uuid().optional(),
  /** FEAT-024 P9: only guests that carry this guest tag (exact name; the tag catalogue's usage list). */
  tag: z.string().trim().min(1).max(40).optional(),
});
export type GuestQuery = z.infer<typeof GuestQuery>;

/** FEAT-024 P6: a guest's figures at one location (the prototype's Visits and Last columns). */
export const GuestHere = z.object({
  visits: z.int(),
  noShows: z.int(),
  /** The business date of the last finished visit there; null = none. */
  lastVisit: z.iso.date().nullable(),
});
export type GuestHere = z.infer<typeof GuestHere>;

export const GuestListItem = GuestSummary.extend({ here: GuestHere.nullable() });
export type GuestListItem = z.infer<typeof GuestListItem>;

export const GuestPage = z.object({
  items: z.array(GuestListItem),
  nextCursor: z.string().nullable(),
  /** FEAT-024 P6: how many live guests match (the prototype's "N guests"). */
  total: z.int(),
});
export type GuestPage = z.infer<typeof GuestPage>;

export const RecordConsentRequest = z.strictObject({
  kind: ConsentKind,
  granted: z.boolean(),
  /** Defaults to staff (recorded by the signed-in user). */
  source: ConsentSource.optional(),
});
export type RecordConsentRequest = z.infer<typeof RecordConsentRequest>;

/** Merge `sourceGuestId` into the guest of the path (the survivor). Both versions are checked. */
export const MergeGuestRequest = z.strictObject({
  sourceGuestId: z.uuid(),
  version: z.int().min(1),
  sourceVersion: z.int().min(1),
  reason: AuditReason,
});
export type MergeGuestRequest = z.infer<typeof MergeGuestRequest>;

export const MergeResult = z.object({
  mergeId: z.uuid(),
  guest: Guest,
});
export type MergeResult = z.infer<typeof MergeResult>;

export const ReasonRequest = z.strictObject({ reason: AuditReason });

/**
 * FEAT-024 P6 (register DR-161 e; decision B9): POST /guests/{id}/anonymise —
 * staff "Delete" of a guest anonymises the profile as retention does; it is
 * never deleted. `guest.merge` (managers), with the version and a reason.
 */
export const AnonymiseGuestRequest = z.strictObject({ reason: AuditReason, version: z.int().min(1) });
export type AnonymiseGuestRequest = z.infer<typeof AnonymiseGuestRequest>;
export type ReasonRequest = z.infer<typeof ReasonRequest>;

export const UndoMergeResult = z.object({
  guest: Guest,
  restored: Guest,
});
export type UndoMergeResult = z.infer<typeof UndoMergeResult>;

export const ConsentEvent = z.object({
  kind: ConsentHistoryKind,
  granted: z.boolean(),
  source: ConsentHistorySource,
  occurredAt: Instant,
});

/** A guest's data for a data-subject access request (GDPR); profiles merged into it are included. */
export const GuestExport = z.object({
  exportedAt: Instant,
  guest: Guest,
  mergedProfiles: z.array(Guest),
  consentHistory: z.array(ConsentEvent.extend({ guestId: z.uuid() })),
});
export type GuestExport = z.infer<typeof GuestExport>;
