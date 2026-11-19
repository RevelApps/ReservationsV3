import { z } from 'zod';
import { CountryCode, IanaTimeZone, Slug } from '../tenancy/location.ts';

/**
 * External restaurant data (block B34; EXT-001..003, ADM-002; decisions B4,
 * B6, T8; ADR 0015; registers DR-02, DR-98;
 * docs/integrations/EXTERNAL-RESTAURANT-DATA.md).
 *
 * Two parts:
 * 1. The **normalised models** the adapter produces. The provider's own API is
 *    not documented yet (DR-02): the simulated provider speaks these models
 *    directly, and the real provider gets a mapper in front of them once its
 *    formats are known. Every record is validated here; an invalid record is
 *    rejected with field names and codes only (never its values), and the run
 *    goes on.
 * 2. The console's HTTP contracts: sync status per link, provider search, and
 *    creating an organisation from an external record (DR-98 c).
 */

const text = (max: number) => z.string().trim().min(1).max(max);
/** Trimmed text, or null for missing / empty. */
const optionalText = (max: number) =>
  z
    .string()
    .nullish()
    .transform((value) => {
      const trimmed = value?.trim();
      return trimmed ? trimmed : null;
    })
    .pipe(z.string().max(max).nullable());

/** EU VAT number: country prefix plus 2–12 letters or digits; spaces and dots are removed. */
const vatNumber = z
  .string()
  .nullish()
  .transform((value) => {
    const compact = value?.replace(/[\s.]/g, '').toUpperCase();
    return compact ? compact : null;
  })
  .pipe(
    z
      .string()
      .regex(/^[A-Z]{2}[A-Z0-9]{2,12}$/, 'vat')
      .nullable(),
  );

/** Chamber of Commerce (KvK) or similar registration number: 4–20 letters or digits. */
const registrationNumber = z
  .string()
  .nullish()
  .transform((value) => {
    const compact = value?.replace(/[\s.]/g, '');
    return compact ? compact : null;
  })
  .pipe(
    z
      .string()
      .regex(/^[A-Za-z0-9]{4,20}$/, 'registration')
      .nullable(),
  );

const externalId = z.string().trim().min(1).max(100);

/** Restaurant and location reference data (EXT-001): the fields the third-party system owns (DR-98 b). */
export const ExternalRestaurantModel = z.object({
  externalId,
  name: text(200),
  street: optionalText(200),
  postcode: optionalText(20),
  town: text(100),
  country: z.string().trim().toUpperCase().pipe(CountryCode),
  phone: optionalText(40),
  vatNumber,
  cocNumber: registrationNumber,
});
export type ExternalRestaurantModel = z.infer<typeof ExternalRestaurantModel>;

/** A product of the catalogue with its group (EXT-002). Prices in cents; no personal data. */
export const ExternalProductModel = z.object({
  externalId,
  name: text(200),
  groupId: optionalText(100),
  groupName: optionalText(200),
  priceCents: z.int().min(0).max(10_000_000).nullable(),
  active: z.boolean(),
});
export type ExternalProductModel = z.infer<typeof ExternalProductModel>;

/** Revenue per bill or table and business date (EXT-003). Amounts in cents, refunds negative; no guest data. */
export const RevenueRecordModel = z.object({
  externalId,
  businessDate: z.iso.date(),
  amountCents: z.int().min(-100_000_000).max(100_000_000),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/),
  tableRef: optionalText(50),
  closedAt: z.iso.datetime({ offset: true }).nullable(),
});
export type RevenueRecordModel = z.infer<typeof RevenueRecordModel>;

/** What one synchronisation run imports (one run per link and kind). */
export const ExternalSyncKind = z.enum(['reference', 'products', 'revenue']);
export type ExternalSyncKind = z.infer<typeof ExternalSyncKind>;

/** A rejected record: which one and why, never its values. */
export const ExternalRecordIssue = z.object({
  externalId: z.string().nullable(),
  field: z.string(),
  code: z.string(),
});
export type ExternalRecordIssue = z.infer<typeof ExternalRecordIssue>;

export type NormalisedRecord<T> = { ok: true; value: T } | { ok: false; issues: ExternalRecordIssue[] };

const MODELS = {
  reference: ExternalRestaurantModel,
  products: ExternalProductModel,
  revenue: RevenueRecordModel,
} as const;

export type ModelOf<K extends ExternalSyncKind> = z.infer<(typeof MODELS)[K]>;

/** Validates and normalises one provider record (pure; unit-tested). */
export function normaliseExternal<K extends ExternalSyncKind>(kind: K, raw: unknown): NormalisedRecord<ModelOf<K>> {
  const parsed = MODELS[kind].safeParse(raw);
  if (parsed.success) return { ok: true, value: parsed.data as ModelOf<K> };
  const id =
    typeof raw === 'object' && raw !== null && typeof (raw as { externalId?: unknown }).externalId === 'string'
      ? (raw as { externalId: string }).externalId.trim().slice(0, 100) || null
      : null;
  return {
    ok: false,
    issues: parsed.error.issues.map((issue) => ({
      externalId: id,
      field: issue.path.map(String).join('.') || 'record',
      code: issue.code === 'invalid_format' || issue.code === 'custom' ? 'format' : issue.code,
    })),
  };
}

/** The location fields the third-party system owns while the link is verified (DR-98 b). */
export const EXTERNALLY_OWNED_LOCATION_FIELDS = [
  'name',
  'address.line',
  'address.postalCode',
  'address.town',
  'phone',
] as const;

/** At most this many rejected records are kept per run (counts stay complete). */
export const MAX_RUN_ISSUES = 50;

// ---------------------------------------------------------------- console

export const ExternalRunStatus = z.enum(['running', 'succeeded', 'failed']);
export type ExternalRunStatus = z.infer<typeof ExternalRunStatus>;

export const ExternalSyncKindStatus = z.object({
  kind: ExternalSyncKind,
  lastSuccessAt: z.iso.datetime({ offset: true }).nullable(),
  lastRunAt: z.iso.datetime({ offset: true }).nullable(),
  lastStatus: ExternalRunStatus.nullable(),
  /** Records the last run rejected (validation), and the first issues. */
  rejected: z.int().min(0),
  issues: z.array(ExternalRecordIssue),
  /** The last failure, a short code-like text without secrets (transport errors). */
  failure: z.string().nullable(),
});
export type ExternalSyncKindStatus = z.infer<typeof ExternalSyncKindStatus>;

/**
 * - `not_synced`: the link is not verified (proposed, rejected or unlinked) —
 *   data imported earlier stays, no longer synchronised;
 * - `never`: verified, no run yet;
 * - `failing`: the last run of some kind failed;
 * - `ok`: the last run of every kind that ran succeeded.
 */
export const ExternalSyncState = z.enum(['not_synced', 'never', 'failing', 'ok']);
export type ExternalSyncState = z.infer<typeof ExternalSyncState>;

export const ExternalSyncStatus = z.object({
  state: ExternalSyncState,
  /** The last time every kind had succeeded at least once: the oldest of the kinds' last successes. */
  lastSuccessAt: z.iso.datetime({ offset: true }).nullable(),
  kinds: z.array(ExternalSyncKindStatus),
  products: z.int().min(0),
  revenueRecords: z.int().min(0),
});
export type ExternalSyncStatus = z.infer<typeof ExternalSyncStatus>;

/** Derives the link's sync state (pure; unit-tested). */
export function externalSyncState(
  linkStatus: 'proposed' | 'verified' | 'rejected' | 'unlinked',
  kinds: readonly Pick<ExternalSyncKindStatus, 'lastStatus'>[],
): ExternalSyncState {
  if (linkStatus !== 'verified') return 'not_synced';
  const ran = kinds.filter((k) => k.lastStatus !== null);
  if (ran.length === 0) return 'never';
  if (ran.some((k) => k.lastStatus === 'failed')) return 'failing';
  return 'ok';
}

export const ExternalRecordSearchQuery = z.strictObject({ q: z.string().trim().min(2).max(100) });
export type ExternalRecordSearchQuery = z.infer<typeof ExternalRecordSearchQuery>;

/** A provider record as the console shows it, with the location it is verified for, if any. */
export const ExternalRecord = z.object({
  externalId: z.string(),
  name: z.string(),
  street: z.string().nullable(),
  postcode: z.string().nullable(),
  town: z.string(),
  country: z.string(),
  phone: z.string().nullable(),
  vatNumber: z.string().nullable(),
  cocNumber: z.string().nullable(),
  linkedLocationId: z.uuid().nullable(),
});
export type ExternalRecord = z.infer<typeof ExternalRecord>;

export const ExternalRecordList = z.object({ items: z.array(ExternalRecord) });
export type ExternalRecordList = z.infer<typeof ExternalRecordList>;

/**
 * Create an organisation and its first location from an external record
 * (decision B4, third channel; DR-98 c). The name, address, phone, VAT and
 * Chamber of Commerce numbers come from the provider, read again by the
 * server; the admin supplies what Guestit owns.
 */
export const CreateOrganisationFromExternalRequest = z.strictObject({
  externalRestaurantId: externalId,
  slug: Slug,
  publicSlug: Slug,
  timezone: IanaTimeZone,
  ownerEmail: z.email().max(254),
  email: z.email().max(254).nullable().optional(),
  duplicateReason: z
    .string()
    .max(500)
    .refine((value) => value.trim().length >= 5, 'at least 5 characters')
    .optional(),
});
export type CreateOrganisationFromExternalRequest = z.infer<typeof CreateOrganisationFromExternalRequest>;
