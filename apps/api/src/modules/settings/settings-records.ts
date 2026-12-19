import type { Transaction } from 'kysely';
import type { DB } from '../../database/db.generated';

/**
 * Configuration inheritance (block B22a; HQ-003; registers DR-72 b, DR-73
 * interpretation 2): organisation default → location override → effective
 * value. The one place that resolves an inheritable value; every reader (the
 * reservation domain, availability, the public booking page, the settings
 * routes) goes through it. A location override is an explicit value in its
 * own row; null there means "from HQ". Never copied values.
 */

export interface OrganisationDefaults {
  leadMinutes: number;
  horizonDays: number;
  onlineMaxParty: number;
  cancelHours: number;
  widgetStyle: 'classic' | 'warm' | 'modern' | 'fresh';
  widgetAccent: string;
  widgetHeadings: 'serif' | 'sans';
  widgetCorners: 8 | 12 | 16;
  /** 0 while no row exists (the built-in defaults apply). */
  version: number;
}

/** The built-in defaults: the prototype's values (rules, widget), as the migration's column defaults. */
export const BUILT_IN_DEFAULTS: OrganisationDefaults = {
  leadMinutes: 60,
  horizonDays: 90,
  onlineMaxParty: 10,
  cancelHours: 24,
  widgetStyle: 'classic',
  // The staff app's action colour (owner 2026-11-24, register DR-121).
  widgetAccent: '#242222',
  widgetHeadings: 'serif',
  widgetCorners: 12,
  version: 0,
};

export async function loadOrganisationDefaults(
  trx: Transaction<DB>,
  organisationId: string,
): Promise<OrganisationDefaults> {
  const row = await trx
    .selectFrom('organisation_settings')
    .selectAll()
    .where('organisation_id', '=', organisationId)
    .executeTakeFirst();
  if (!row) return BUILT_IN_DEFAULTS;
  return {
    leadMinutes: row.lead_minutes,
    horizonDays: row.horizon_days,
    onlineMaxParty: row.online_max_party,
    cancelHours: row.cancel_hours,
    widgetStyle: row.widget_style as OrganisationDefaults['widgetStyle'],
    widgetAccent: row.widget_accent,
    widgetHeadings: row.widget_headings as OrganisationDefaults['widgetHeadings'],
    widgetCorners: row.widget_corners as OrganisationDefaults['widgetCorners'],
    version: row.version,
  };
}

/** One inheritable value: the local override wins; otherwise HQ's. */
export function resolve<T>(
  local: T | null | undefined,
  organisation: T,
): { value: T; source: 'organisation' | 'location'; organisation: T } {
  return local === null || local === undefined
    ? { value: organisation, source: 'organisation', organisation }
    : { value: local, source: 'location', organisation };
}

export interface WidgetSettings {
  style: OrganisationDefaults['widgetStyle'];
  accent: string;
  headings: OrganisationDefaults['widgetHeadings'];
  corners: OrganisationDefaults['widgetCorners'];
  askPhone: boolean;
  askOccasion: boolean;
  askNote: boolean;
  /** ZC item 11: an asked occasion / note is also required online. */
  requireOccasion: boolean;
  requireNote: boolean;
  askMarketing: boolean;
  fullerTimesHint: boolean;
  showOffers: boolean;
}

/** The location's own widget row (null styling = from HQ); the defaults when it has none yet. */
export async function loadWidgetRow(trx: Transaction<DB>, locationId: string) {
  const row = await trx
    .selectFrom('location_widget_settings')
    .selectAll()
    .where('location_id', '=', locationId)
    .executeTakeFirst();
  return {
    style: (row?.style ?? null) as OrganisationDefaults['widgetStyle'] | null,
    accent: row?.accent ?? null,
    headings: (row?.headings ?? null) as OrganisationDefaults['widgetHeadings'] | null,
    corners: (row?.corners ?? null) as OrganisationDefaults['widgetCorners'] | null,
    askPhone: row?.ask_phone ?? true,
    askOccasion: row?.ask_occasion ?? true,
    askNote: row?.ask_note ?? true,
    requireOccasion: row?.require_occasion ?? false,
    requireNote: row?.require_note ?? false,
    askMarketing: row?.ask_marketing ?? false,
    fullerTimesHint: row?.fuller_times_hint ?? true,
    showOffers: row?.show_offers ?? true,
    /** Block B29: kept out of the public widget object; the booking page gets the type list instead. */
    askReservationType: row?.reservation_types_enabled ?? false,
    /** Block B32 (FEAT-007 P18; DR-95 d): on unless switched off; the booking page reads it through the offers. */
    bookingExperiences: row?.booking_experiences_enabled ?? true,
    version: row?.version ?? 0,
  };
}

/** The effective widget of a location (the public booking page; block B37). */
export async function loadWidgetSettings(
  trx: Transaction<DB>,
  organisationId: string,
  locationId: string,
): Promise<WidgetSettings> {
  const [defaults, row] = await Promise.all([
    loadOrganisationDefaults(trx, organisationId),
    loadWidgetRow(trx, locationId),
  ]);
  return {
    style: resolve(row.style, defaults.widgetStyle).value,
    accent: resolve(row.accent, defaults.widgetAccent).value,
    headings: resolve(row.headings, defaults.widgetHeadings).value,
    corners: resolve(row.corners, defaults.widgetCorners).value,
    askPhone: row.askPhone,
    askOccasion: row.askOccasion,
    askNote: row.askNote,
    requireOccasion: row.requireOccasion,
    requireNote: row.requireNote,
    askMarketing: row.askMarketing,
    fullerTimesHint: row.fullerTimesHint,
    showOffers: row.showOffers,
  };
}
