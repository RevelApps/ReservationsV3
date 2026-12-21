import {
  normaliseInvoiceDetails,
  type ConsentKind,
  type ConsentState,
  type Guest,
  type GuestAllergy,
  type GuestLocationData,
  type GuestSummary,
  type InvoiceDetails,
  type ReviewConsentKind,
  type ReviewConsentState,
} from '@guestit/contracts';
import { sql, type Selectable, type Transaction } from 'kysely';
import type { DB, Guest as GuestRow, GuestLocationData as LocationDataRow } from '../../database/db.generated';
import type { Reach } from '../tenancy/access';

/**
 * Reading guests (block B08), shared by the guest and merge services. Every
 * function runs inside a transaction that already carries the organisation's
 * tenant context; the explicit organisation filter is the second lock.
 */

export type GuestRecord = Selectable<GuestRow>;
export type LocationDataRecord = Selectable<LocationDataRow>;

const CONSENT_KINDS: ConsentKind[] = ['marketing', 'sms'];
/** DR-194: the review-request consent kinds, shown apart from marketing consent. */
const REVIEW_CONSENT_KINDS: ReviewConsentKind[] = ['review_email', 'review_sms'];

const iso = (value: Date | string) => new Date(value).toISOString();

export function statusOf(row: GuestRecord): Guest['status'] {
  if (row.anonymised_at) return 'anonymised';
  if (row.merged_into_id) return 'merged';
  // Block B25 (DR-103 d): archived by an import rollback; readable, not editable.
  if (row.archived_at) return 'archived';
  return 'live';
}

export async function findGuest(
  trx: Transaction<DB>,
  organisationId: string,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<GuestRecord | undefined> {
  let query = trx.selectFrom('guest').selectAll().where('organisation_id', '=', organisationId).where('id', '=', id);
  if (options.forUpdate) query = query.forUpdate();
  return query.executeTakeFirst();
}

/** The guest and every profile merged into it, directly or through earlier merges. */
export async function mergedFamily(trx: Transaction<DB>, organisationId: string, id: string): Promise<string[]> {
  const { rows } = await sql<{ id: string }>`
    WITH RECURSIVE family AS (
      SELECT g.id FROM guest g WHERE g.organisation_id = ${organisationId} AND g.id = ${id}
      UNION
      SELECT g.id FROM guest g JOIN family f ON g.merged_into_id = f.id WHERE g.organisation_id = ${organisationId}
    )
    SELECT id FROM family`.execute(trx);
  return rows.map((row) => row.id);
}

/**
 * Consent is derived from events (acceptance 5): per kind, the latest event of
 * the guest or of a profile merged into it decides; no event = not granted.
 */
export async function consentOf(
  trx: Transaction<DB>,
  organisationId: string,
  guestIds: string[],
): Promise<ConsentState[]> {
  const rows = await trx
    .selectFrom('consent_event')
    .select(['kind', 'granted', 'occurred_at'])
    .where('organisation_id', '=', organisationId)
    .where('guest_id', 'in', guestIds)
    .orderBy('occurred_at', 'desc')
    .orderBy('id', 'desc')
    .execute();
  return CONSENT_KINDS.map((kind) => {
    const latest = rows.find((row) => row.kind === kind);
    return { kind, granted: latest?.granted ?? false, since: latest ? iso(latest.occurred_at) : null };
  });
}

/** DR-194: review-request consent, derived from events as marketing consent is (no event: not recorded). */
export async function reviewConsentOf(
  trx: Transaction<DB>,
  organisationId: string,
  guestIds: string[],
): Promise<ReviewConsentState[]> {
  const rows = await trx
    .selectFrom('consent_event')
    .select(['kind', 'granted', 'occurred_at'])
    .where('organisation_id', '=', organisationId)
    .where('guest_id', 'in', guestIds)
    .where('kind', 'in', REVIEW_CONSENT_KINDS)
    .orderBy('occurred_at', 'desc')
    .orderBy('id', 'desc')
    .execute();
  return REVIEW_CONSENT_KINDS.map((kind) => {
    const latest = rows.find((row) => row.kind === kind);
    return { kind, granted: latest?.granted ?? false, since: latest ? iso(latest.occurred_at) : null };
  });
}

/**
 * DR-194: the allergies of the guest and the profiles merged into it (health
 * data). Read only for the guest detail; never for a summary, list or search.
 */
export async function allergiesOf(
  trx: Transaction<DB>,
  organisationId: string,
  guestIds: string[],
): Promise<GuestAllergy[]> {
  const rows = await trx
    .selectFrom('guest_allergy')
    .select(['allergens', 'text', 'source', 'confirmed_at'])
    .where('organisation_id', '=', organisationId)
    .where('guest_id', 'in', guestIds)
    .orderBy('created_at')
    .execute();
  return rows.map((row) => ({
    allergens: row.allergens as GuestAllergy['allergens'],
    text: row.text,
    source: row.source as GuestAllergy['source'],
    confirmedAt: row.confirmed_at ? iso(row.confirmed_at) : null,
  }));
}

export async function locationDataOf(
  trx: Transaction<DB>,
  organisationId: string,
  guestId: string,
  reach: Reach,
): Promise<LocationDataRecord[]> {
  let query = trx
    .selectFrom('guest_location_data')
    .selectAll()
    .where('organisation_id', '=', organisationId)
    .where('guest_id', '=', guestId);
  if (reach !== 'all') {
    if (reach.length === 0) return [];
    query = query.where('location_id', 'in', [...reach]);
  }
  return query.orderBy('location_id').execute();
}

export function toLocationData(row: LocationDataRecord): GuestLocationData {
  return {
    locationId: row.location_id,
    notes: row.notes,
    tags: row.tags,
    visits: row.visits,
    noShows: row.no_shows,
    // DR-194: the source system's own history, apart from ours.
    importedBookings: row.imported_bookings,
    importedNoShow: row.imported_no_show,
    importedSource: row.imported_source,
    lateCancellations: row.late_cancellations,
  };
}

export function toSummary(row: GuestRecord, phoneShared: boolean): GuestSummary {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    phoneShared,
    blocked: row.blocked,
    tags: row.tags,
  };
}

export async function toGuest(
  trx: Transaction<DB>,
  row: GuestRecord,
  context: { reach: Reach; phoneShared: boolean },
): Promise<Guest> {
  const family = await mergedFamily(trx, row.organisation_id, row.id);
  return {
    ...toSummary(row, context.phoneShared),
    organisationId: row.organisation_id,
    salutation: (row.salutation as Guest['salutation']) ?? null,
    firstName: row.first_name,
    lastName: row.last_name,
    companyName: row.company_name,
    country: row.country,
    birthday:
      row.birth_month !== null && row.birth_day !== null ? { month: row.birth_month, day: row.birth_day } : null,
    language: (row.language as Guest['language']) ?? null,
    notes: row.notes,
    invoiceDetails: invoiceDetailsOf(row.invoice_details),
    status: statusOf(row),
    mergedIntoId: row.merged_into_id,
    consent: await consentOf(trx, row.organisation_id, family),
    locations: (await locationDataOf(trx, row.organisation_id, row.id, context.reach)).map(toLocationData),
    lastActivityAt: iso(row.last_activity_at),
    customerSince: row.customer_since ? iso(row.customer_since) : null,
    reviewConsent: await reviewConsentOf(trx, row.organisation_id, family),
    // DR-194 (Codex review, point 3): an anonymised profile never shows allergies (its family's neither).
    allergies: row.anonymised_at ? [] : await allergiesOf(trx, row.organisation_id, family),
    version: row.version,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

/** The saved invoice details of a guest (block B31; FEAT-006 P4): the stored JSON read back field by field. */
export function invoiceDetailsOf(value: unknown): InvoiceDetails | null {
  if (value === null || typeof value !== 'object') return null;
  const stored = value as Record<string, unknown>;
  const field = (key: string) =>
    typeof stored[key] === 'string' && stored[key] !== '' ? (stored[key] as string) : null;
  return normaliseInvoiceDetails({
    name: field('name'),
    address: field('address'),
    email: field('email'),
    attn: field('attn'),
    vatNumber: field('vatNumber'),
    kvkNumber: field('kvkNumber'),
    description: field('description'),
  });
}
