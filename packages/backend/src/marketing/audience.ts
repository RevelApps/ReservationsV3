import { type Locale, MarketingAudienceFilters, SUPPORTED_LOCALES } from '@guestit/contracts';
import { sql, type Transaction } from 'kysely';
import type { DB } from '../database/db.generated.ts';
import type { GuestFacts } from './rules.ts';

/**
 * The readers of marketing campaigns (FEAT-026 P1), shared by the api (the
 * live count, the composer's preview) and the worker (the snapshot). They run
 * in the caller's tenant transaction, so row-level security applies.
 */

export interface MarketingGuest extends GuestFacts {
  id: string;
  firstName: string | null;
  name: string | null;
}

const isLocale = (value: string | null): value is Locale =>
  value !== null && (SUPPORTED_LOCALES as readonly string[]).includes(value);

/**
 * Every guest known at the location (a guest_location_data row), with what
 * the filter and the consent decision need: visits, the last finished visit
 * here, language, the guest's and the location's tags, the address, merged,
 * anonymised, blocked, and the latest marketing consent event of the
 * organisation. Archived profiles (an import rollback) are not guests.
 */
export async function locationGuests(
  trx: Transaction<DB>,
  organisationId: string,
  locationId: string,
): Promise<MarketingGuest[]> {
  const rows = await trx
    .selectFrom('guest_location_data as d')
    .innerJoin('guest as g', (join) =>
      join.onRef('g.id', '=', 'd.guest_id').onRef('g.organisation_id', '=', 'd.organisation_id'),
    )
    .select([
      'g.id',
      'g.email',
      'g.first_name',
      'g.name',
      'g.language',
      'g.tags',
      'g.merged_into_id',
      'g.anonymised_at',
      'g.blocked',
      'd.visits',
      'd.tags as location_tags',
      sql<Date | null>`(SELECT max(r.start_at) FROM reservation r
        WHERE r.location_id = d.location_id AND r.guest_id = g.id AND r.visit_status = 'done')`.as('last_visit_at'),
      sql<{ id: string; granted: boolean; source: string } | null>`(SELECT jsonb_build_object('id', c.id,
          'granted', c.granted, 'source', c.source)
        FROM consent_event c
        WHERE c.organisation_id = g.organisation_id AND c.guest_id = g.id AND c.kind = 'marketing'
        ORDER BY c.occurred_at DESC, c.id DESC LIMIT 1)`.as('consent'),
    ])
    .where('d.organisation_id', '=', organisationId)
    .where('d.location_id', '=', locationId)
    .where('g.archived_at', 'is', null)
    .orderBy('g.id')
    .execute();
  return rows.map((row) => ({
    id: row.id,
    firstName: row.first_name,
    name: row.name,
    email: row.email,
    language: isLocale(row.language) ? row.language : null,
    tags: [...(row.tags ?? []), ...(row.location_tags ?? [])],
    visits: row.visits,
    lastVisitAt: row.last_visit_at ? new Date(row.last_visit_at) : null,
    mergedIntoId: row.merged_into_id,
    anonymisedAt: row.anonymised_at ? new Date(row.anonymised_at) : null,
    blocked: row.blocked,
    consent: row.consent,
  }));
}

/** An audience's stored filter; a row that no longer parses filters nothing out (it is shown as stored). */
export function parseFilters(value: unknown): MarketingAudienceFilters {
  const parsed = MarketingAudienceFilters.safeParse(value);
  return parsed.success ? parsed.data : {};
}

/** The organisation's marketing settings as the rules need them; no row = the defaults (O2-O4, DR-175). */
export interface MarketingSettingsRow {
  replyTo: string | null;
  footerAddress: string | null;
  ownFromAddress: string | null;
  ownDomain: string | null;
  ownDomainToken: string | null;
  ownDomainStatus: 'none' | 'pending' | 'verified' | 'failed';
  ownDomainCheckedAt: Date | null;
  ownDomainVerifiedAt: Date | null;
  quietStart: string;
  quietEnd: string;
  frequencyCap: number;
  frequencyDays: number;
  ratePerMinute: number;
  attributionDays: number;
  approvalRequired: boolean;
  softOptIn: boolean;
  openTracking: boolean;
  version: number;
}

export const MARKETING_DEFAULTS: MarketingSettingsRow = {
  replyTo: null,
  footerAddress: null,
  ownFromAddress: null,
  ownDomain: null,
  ownDomainToken: null,
  ownDomainStatus: 'none',
  ownDomainCheckedAt: null,
  ownDomainVerifiedAt: null,
  quietStart: '21:00',
  quietEnd: '09:00',
  frequencyCap: 4,
  frequencyDays: 30,
  ratePerMinute: 200,
  attributionDays: 14,
  approvalRequired: false,
  softOptIn: false,
  openTracking: false,
  version: 0,
};

export async function marketingSettings(
  trx: Transaction<DB>,
  organisationId: string,
  lock = false,
): Promise<MarketingSettingsRow> {
  let query = trx.selectFrom('marketing_settings').selectAll().where('organisation_id', '=', organisationId);
  if (lock) query = query.forUpdate();
  const row = await query.executeTakeFirst();
  if (!row) return MARKETING_DEFAULTS;
  return {
    replyTo: row.reply_to,
    footerAddress: row.footer_address,
    ownFromAddress: row.own_from_address,
    ownDomain: row.own_domain,
    ownDomainToken: row.own_domain_token,
    ownDomainStatus: row.own_domain_status as MarketingSettingsRow['ownDomainStatus'],
    ownDomainCheckedAt: row.own_domain_checked_at ? new Date(row.own_domain_checked_at) : null,
    ownDomainVerifiedAt: row.own_domain_verified_at ? new Date(row.own_domain_verified_at) : null,
    quietStart: String(row.quiet_start).slice(0, 5),
    quietEnd: String(row.quiet_end).slice(0, 5),
    frequencyCap: row.frequency_cap,
    frequencyDays: row.frequency_days,
    ratePerMinute: row.rate_per_minute,
    attributionDays: row.attribution_days,
    approvalRequired: row.approval_required,
    softOptIn: row.soft_opt_in,
    openTracking: row.open_tracking,
    version: row.version,
  };
}

/**
 * O4 (DR-165): how many campaign e-mails each guest of the organisation was
 * queued since `since`, across all its locations. The count spans locations
 * while the caller's context is one location, so it goes through a SECURITY
 * DEFINER function that answers only for the organisation in context.
 */
export async function marketingSentSince(
  trx: Transaction<DB>,
  organisationId: string,
  since: Date,
): Promise<Map<string, number>> {
  const { rows } = await sql<{ guest_id: string; sent: number }>`
    SELECT guest_id, sent FROM app_marketing_sent_since(${organisationId}::uuid, ${since})`.execute(trx);
  return new Map(rows.map((row) => [row.guest_id, Number(row.sent)]));
}
