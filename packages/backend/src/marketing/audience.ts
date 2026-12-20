import { type Locale, MarketingAudienceFilters, SUPPORTED_LOCALES } from '@guestit/contracts';
import { sql, type Transaction } from 'kysely';
import type { DB } from '../database/db.generated.ts';
import { ROLLED_BACK } from '../imports/consent.ts';
import type { ConsentFacts, GuestFacts } from './rules.ts';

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
 * DR-194 (j), Codex round 2, point 1 (the lead, 2026-12-20): an opt-out binds
 * the address or the number, not only the profile that gave it. Per e-mail
 * key (marketing) and per E.164 number (`marketing_sms` and `sms`), the latest
 * no over every profile of the organisation, archived and merged included.
 * The contact is the event's own (consent_event.email_key, phone_key: the
 * contact the decision was given for; Codex review of 0fb2c210, point 1), not
 * the profile's current one, so an opt-out stays with the old address after a
 * change and the new address does not inherit it.
 * Only a no of the guest or an explicit no of staff counts (an opt-out, an
 * unsubscribe, a STOP). A `contact_changed` withdrawal does not (the lead,
 * 2026-12-20: it is not the guest's choice and ends only its own profile's
 * consent), nor does a rolled-back import's withdrawal (`import_rollback`) (the lead, 2026-12-20: a rolled-back import neutralises its own
 * grant; ROLLED_BACK in imports/consent.ts). It still binds its own profile
 * through that profile's latest event.
 */
export function addressNoes(organisationId: string) {
  return sql<{ key: string; no_at: Date }>`(SELECT c.email_key AS key, max(c.occurred_at) AS no_at
    FROM consent_event c
    WHERE c.organisation_id = ${organisationId} AND c.kind = 'marketing' AND NOT c.granted
      AND c.source NOT IN ('import_rollback', 'contact_changed') AND c.email_key IS NOT NULL
    GROUP BY c.email_key)`.as('address_no');
}

/** As addressNoes, per number: the latest no of `marketing_sms` (the SMS opt-out link) or `sms` (STOP). */
export function numberNoes(organisationId: string) {
  return sql<{ key: string; no_at: Date }>`(SELECT c.phone_key AS key, max(c.occurred_at) AS no_at
    FROM consent_event c
    WHERE c.organisation_id = ${organisationId} AND c.kind IN ('marketing_sms', 'sms') AND NOT c.granted
      AND c.source NOT IN ('import_rollback', 'contact_changed') AND c.phone_key IS NOT NULL
    GROUP BY c.phone_key)`.as('number_no');
}

/**
 * The join of addressNoes and numberNoes to the guest `g`: key with key, the guest's current contact keyed by
 * the database's one normalisation (consent_email_key, consent_phone_key; Codex review of 221fb1e3, point 3).
 */
export const onAddressKey = sql<boolean>`address_no.key = consent_email_key(g.email_key)`;
export const onNumberKey = sql<boolean>`number_no.key = consent_phone_key(g.phone)`;

/**
 * Has the guest's address opted out (addressNoes, joined as `address_no` on
 * `g.email_key`)? Yes when that no is not older than the guest's own latest
 * marketing yes for this address (a yes counts only for its own contact; Codex
 * review of 9ce42f96, point 4): a yes the guest gave on this profile after the no
 * counts again; a yes on another profile never grants anything here. Without an own
 * yes, any no of the address ends soft opt-in (the guest's own no decides
 * through its latest event anyway).
 */
export const addressOptedOut = sql<boolean>`(address_no.no_at IS NOT NULL AND address_no.no_at >= COALESCE(
  (SELECT max(c.occurred_at) FROM consent_event c
    WHERE c.organisation_id = g.organisation_id AND c.guest_id = g.id AND c.kind = 'marketing' AND c.granted
      AND c.email_key = consent_email_key(g.email_key)),
  '-infinity'::timestamptz))`;

/**
 * As addressOptedOut, for the number (`number_no` on `g.phone`). DR-194 (j), Codex review of 0fb2c210, point 4:
 * against the own latest yes that counts for marketing SMS, a `marketing_sms` yes or a `marketing` yes that counts
 * for SMS (marketingYesCounts: not an import's); a service-SMS yes (`sms`) does not.
 */
export const numberOptedOut = sql<boolean>`(number_no.no_at IS NOT NULL AND number_no.no_at >= COALESCE(
  (SELECT max(c.occurred_at) FROM consent_event c
    WHERE c.organisation_id = g.organisation_id AND c.guest_id = g.id AND c.granted
      AND c.phone_key = consent_phone_key(g.phone)
      AND (c.kind = 'marketing_sms' OR (c.kind = 'marketing' AND c.source <> 'import'))),
  '-infinity'::timestamptz))`;

/** A marketing consent event as the decision reads it: whether it is for the profile's current contact. */
type FactEvent = { id: string; granted: boolean; source: string; address: boolean; number: boolean };
// Codex review of 9ce42f96, point 5: a tagged expression, no raw SQL text (sql-static.test.ts).
const eventFact = sql`jsonb_build_object('id', c.id, 'granted', c.granted, 'source', c.source,
    'address', COALESCE(c.email_key = consent_email_key(g.email_key), false),
    'number', COALESCE(c.phone_key = consent_phone_key(g.phone), false))`;

/**
 * The consent facts of the guest `g` that the marketing decision reads
 * (rules.ts, mayMarket), selected the same way by the audience, the campaign
 * batch and the delivery worker (DR-194 (j), Codex review of 221fb1e3, points
 * 2 and 4). The caller joins addressNoes on onAddressKey and numberNoes on
 * onNumberKey. A yes is for a contact: `address` and `number` say whether the
 * event's key is the profile's current one (point 2).
 */
export const consentFacts = [
  sql<FactEvent | null>`(SELECT ${eventFact}
    FROM consent_event c
    WHERE c.organisation_id = g.organisation_id AND c.guest_id = g.id AND c.kind = 'marketing'
    ORDER BY c.occurred_at DESC, c.id DESC LIMIT 1)`.as('consent'),
  // DR-194 (j), Codex review of 0fb2c210, point 3: for SMS, an e-mail change's withdrawal does not count.
  sql<FactEvent | null>`(SELECT ${eventFact}
    FROM consent_event c
    WHERE c.organisation_id = g.organisation_id AND c.guest_id = g.id AND c.kind = 'marketing'
      AND c.source <> 'contact_changed'
    ORDER BY c.occurred_at DESC, c.id DESC LIMIT 1)`.as('consent_for_sms'),
  // P2: the guest's marketing-SMS consent. DR-176 (2026-12-12): the SMS opt-out link writes no to
  // `marketing_sms` (marketing only); a STOP reply writes no to `sms` (every SMS). Either no withholds.
  sql<{ granted: boolean } | null>`COALESCE(
    (SELECT CASE WHEN c.granted THEN NULL ELSE jsonb_build_object('granted', false) END
      FROM consent_event c
      WHERE c.organisation_id = g.organisation_id AND c.guest_id = g.id AND c.kind = 'marketing_sms'
      ORDER BY c.occurred_at DESC, c.id DESC LIMIT 1),
    (SELECT jsonb_build_object('granted', c.granted)
      FROM consent_event c
      WHERE c.organisation_id = g.organisation_id AND c.guest_id = g.id AND c.kind = 'sms'
      ORDER BY c.occurred_at DESC, c.id DESC LIMIT 1))`.as('sms_consent'),
  // DR-189: the latest marketing-SMS event when it is a yes for the current number, the proof of an SMS send.
  sql<string | null>`(SELECT CASE WHEN c.granted AND COALESCE(c.phone_key = consent_phone_key(g.phone), false)
      THEN c.id END
    FROM consent_event c
    WHERE c.organisation_id = g.organisation_id AND c.guest_id = g.id AND c.kind = 'marketing_sms'
    ORDER BY c.occurred_at DESC, c.id DESC LIMIT 1)`.as('sms_marketing_consent_id'),
  addressOptedOut.as('address_opted_out'),
  numberOptedOut.as('number_opted_out'),
  // Codex review of 221fb1e3, point 4: a STOP of the number on any profile, as smsOptedOut reads it at send.
  // Codex review of 9ce42f96, point 4 (B): a yes only for its own number; a no of this profile always.
  sql<boolean>`COALESCE((SELECT NOT c.granted FROM consent_event c
    WHERE c.organisation_id = g.organisation_id AND c.kind = 'sms'
      AND ((c.guest_id = g.id AND NOT c.granted)
        OR (c.phone_key = consent_phone_key(g.phone) AND c.source <> 'contact_changed'))
      AND NOT ${ROLLED_BACK}
    ORDER BY c.occurred_at DESC, c.id DESC LIMIT 1), false)`.as('number_stopped'),
] as const;

/** The consent facts of a row that selected consentFacts. */
export function consentFactsOf(row: {
  consent: FactEvent | null;
  consent_for_sms: FactEvent | null;
  sms_consent: { granted: boolean } | null;
  sms_marketing_consent_id: string | null;
  address_opted_out: boolean | null;
  number_opted_out: boolean | null;
  number_stopped: boolean | null;
}): ConsentFacts {
  return {
    consent: row.consent,
    consentForSms: row.consent_for_sms,
    smsConsent: row.sms_consent,
    smsMarketingConsent: row.sms_marketing_consent_id ? { id: row.sms_marketing_consent_id } : null,
    addressOptedOut: row.address_opted_out === true,
    numberOptedOut: row.number_opted_out === true,
    numberStopped: row.number_stopped === true,
  };
}

/**
 * Every guest known at the location (a guest_location_data row), with what
 * the filter and the consent decision need: visits, the last finished visit
 * here, language, the guest's and the location's tags, the address, merged,
 * anonymised, blocked, the latest marketing consent event of the
 * organisation, and whether the guest's address or number has opted out on
 * any profile (DR-194 (j)). Archived profiles (an import rollback) are not guests.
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
    .leftJoin(addressNoes(organisationId), (join) => join.on(onAddressKey))
    .leftJoin(numberNoes(organisationId), (join) => join.on(onNumberKey))
    .select([
      'g.id',
      'g.email',
      'g.phone',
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
      ...consentFacts,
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
    phone: row.phone,
    language: isLocale(row.language) ? row.language : null,
    tags: [...(row.tags ?? []), ...(row.location_tags ?? [])],
    visits: row.visits,
    lastVisitAt: row.last_visit_at ? new Date(row.last_visit_at) : null,
    mergedIntoId: row.merged_into_id,
    anonymisedAt: row.anonymised_at ? new Date(row.anonymised_at) : null,
    blocked: row.blocked,
    ...consentFactsOf(row),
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
  /** P2: Guestit's price per SMS segment for this organisation (thousandths of a euro); null = the default. */
  smsPriceMillis: number | null;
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
  smsPriceMillis: null,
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
    smsPriceMillis: row.sms_price_millis,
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

// ── SMS budget (P2; DR-176) ─────────────────────────────────────────────────

/** The location's monthly SMS budget in cents; no row = 0 (no SMS campaigns) and version 0. */
export async function locationSmsBudget(
  trx: Transaction<DB>,
  locationId: string,
  lock = false,
): Promise<{ budgetCents: number; version: number }> {
  let query = trx
    .selectFrom('marketing_location_settings')
    .select(['sms_budget_cents', 'version'])
    .where('location_id', '=', locationId);
  if (lock) query = query.forUpdate();
  const row = await query.executeTakeFirst();
  return row ? { budgetCents: row.sms_budget_cents, version: row.version } : { budgetCents: 0, version: 0 };
}

/** The price of one segment for the organisation: Guestit's price for it, else the configured default. */
export function smsPriceFor(settings: MarketingSettingsRow, defaultMillis: number): number {
  return settings.smsPriceMillis ?? defaultMillis;
}

/**
 * One lock per location for everything that spends its SMS budget: scheduling,
 * approving, a test and a batch take it first, so two of them never both pass
 * the cap (acceptance 5).
 */
export async function lockSmsBudget(trx: Transaction<DB>, locationId: string): Promise<void> {
  await sql`SELECT pg_advisory_xact_lock(hashtext(${`marketing-sms-budget:${locationId}`}))`.execute(trx);
}

/**
 * The marketing segments of the location in a month: every campaign SMS (tests
 * included) queued or sent, by its counted segments; skipped and failed ones
 * cost nothing.
 */
export async function smsSegmentsUsed(trx: Transaction<DB>, locationId: string, from: Date, to: Date): Promise<number> {
  const row = await trx
    .selectFrom('notification')
    .select(sql<string>`coalesce(sum(segments), 0)`.as('n'))
    .where('location_id', '=', locationId)
    .where('stream', '=', 'marketing')
    .where('channel', '=', 'sms')
    .where('status', 'not in', ['skipped', 'failed'])
    .where('created_at', '>=', from)
    .where('created_at', '<', to)
    .executeTakeFirstOrThrow();
  return Number(row.n);
}

/** The estimates of the location's SMS campaigns scheduled in a month that have not started (the reservation). */
export async function smsSegmentsReserved(
  trx: Transaction<DB>,
  locationId: string,
  from: Date,
  to: Date,
  exceptCampaignId: string | null,
): Promise<number> {
  let query = trx
    .selectFrom('marketing_campaign')
    .select(sql<string>`coalesce(sum(sms_estimate_segments), 0)`.as('n'))
    .where('location_id', '=', locationId)
    .where('channel', '=', 'sms')
    .where('status', '=', 'scheduled')
    .where('scheduled_at', '>=', from)
    .where('scheduled_at', '<', to);
  if (exceptCampaignId) query = query.where('id', '<>', exceptCampaignId);
  const row = await query.executeTakeFirstOrThrow();
  return Number(row.n);
}
