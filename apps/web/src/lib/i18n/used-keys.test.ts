import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { PERMISSION_KEYS, TARGET_FIELD_KEYS } from '@guestit/contracts';
import { describe, expect, it } from 'vitest';
import en from './locales/en.json';
import nl from './locales/nl.json';

// Acceptance 5 (block B16): every visible string comes from the locale files,
// and CI fails when a key the code uses is missing in either language.
// Every string literal in src/ that looks like a locale key is checked; keys
// built at runtime are listed explicitly below.

const SRC = join(import.meta.dirname, '..', '..');
const GROUPS = Object.keys(nl).join('|');
const KEY = new RegExp(`['"\`]((?:${GROUPS})\\.[A-Za-z0-9_.]+)['"\`]`, 'g');

/** Keys composed at runtime: template literals with a variable part. */
const DYNAMIC = [
  'language.nl',
  'language.en',
  'placeholder.orgTitle',
  'placeholder.orgBody',
  // block B27a: owner and support-access statuses, duplicate signals, error codes
  ...['invited', 'active'].map((k) => `admin.orgs.ownerStatus.${k}`),
  ...['name_and_town', 'owner_email', 'external_record'].map((k) => `admin.orgs.signal.${k}`),
  ...['ORGANISATION_SLUG_TAKEN', 'PUBLIC_SLUG_TAKEN'].map((k) => `admin.orgs.errors.${k}`),
  ...['live', 'expired', 'revoked'].map((k) => `admin.support.statuses.${k}`),
  // FEAT-041: the tab, the places in a room, the reasons a table is not linked and why a file is refused
  'settings.zones.tab.plan',
  ...['not_in_book', 'twice_in_till', 'twice_in_book', 'no_name'].map((k) => `settings.floorPlan.reason.${k}`),
  ...['entrance', 'exit', 'kitchen', 'stairs', 'reception', 'bar', 'toilets'].map((k) => `floorPlan.place.${k}`),
  ...['not_json', 'not_a_layout', 'too_large'].map((k) => `settings.floorPlan.problem.${k}`),
  'account.sessions.password',
  'account.sessions.pin',
  // block B17: statuses, sources, modes, tabs and outcomes chosen at runtime
  ...['confirmed', 'request', 'cancelled', 'no_show'].map((k) => `res.booking.${k}`),
  ...['expected', 'arrived', 'seated', 'done'].map((k) => `res.visit.${k}`),
  ...['arrived', 'seated', 'done'].map((k) => `res.visitAction.${k}`),
  ...['widget', 'google', 'thefork', 'phone', 'walkin', 'manual', 'import'].map((k) => `res.source.${k}`),
  'res.mode.day',
  'res.mode.service',
  'res.editor.tab.general',
  'res.editor.tab.history',
  'res.occurrence.first',
  'res.occurrence.second',
  'res.occurrence.chosen.first',
  'res.occurrence.chosen.second',
  // FEAT-016: the activity log's titles, fields, kinds, actors, channels and tabs
  ...['created', 'imported', 'cancelled', 'noShow', 'restored', 'confirmed', 'visit', 'checkout', 'voided']
    .concat(['type', 'phase', 'locked', 'unlocked', 'relocated', 'override', 'table', 'zone', 'time', 'date'])
    .concat(['duration', 'partySize', 'status', 'details', 'other'])
    .map((k) => `activity.title.${k}`),
  ...['time', 'date', 'duration', 'partySize', 'table', 'zone', 'status', 'visit', 'type', 'phase', 'offer']
    .concat(['guest', 'tags', 'note', 'occasion', 'contact', 'language', 'source', 'sourceDetail', 'channel'])
    .concat(['deposit', 'locked', 'override'])
    .map((k) => `activity.field.${k}`),
  ...['all', 'new', 'table', 'time', 'status', 'other'].map((k) => `activity.kind.${k}`),
  ...['website', 'google', 'email', 'guest', 'system', 'import', 'staff'].map((k) => `activity.actor.${k}`),
  ...['online', 'counter'].map((k) => `activity.channel.${k}`),
  ...['overview', 'analysis', 'log'].map((k) => `activity.tab.${k}`),
  // FEAT-039: the booking analysis's periods, devices, states, steps, outcomes and review checks
  ...['lunch', 'afternoon', 'dinner', 'late'].map((k) => `reports.analysis.period.${k}`),
  ...['mobile', 'tablet', 'desktop'].map((k) => `reports.analysis.device.${k}`),
  ...['off', 'ready'].flatMap((k) => [`reports.analysis.empty.${k}.title`, `reports.analysis.empty.${k}.body`]),
  ...['opened', 'searched', 'answered', 'offerViewed', 'slotSelected', 'formStarted', 'submitted', 'confirmed'].map(
    (k) => `reports.analysis.funnel.${k}`,
  ),
  ...['preference_available', 'alternative_only', 'no_offer', 'unknown_with_offer'].map(
    (k) => `reports.analysis.outcome.${k}`,
  ),
  ...['preference', 'other_party', 'other_date', 'other_time', 'unknown'].map((k) => `reports.analysis.bookedAs.${k}`),
  ...['same_day', 'week', 'month', 'later'].map((k) => `reports.analysis.horizon.${k}`),
  ...[
    'online_max',
    'booking_window',
    'online_closed',
    'limit',
    'type_rule',
    'table_rule',
    'full',
    'no_times',
    'unknown',
  ].map((k) => `reports.analysis.missed.reasons.${k}`),
  ...['days', 'weekendDays', 'searchedAttempts', 'linkedShare', 'refusedOfTwo'].map(
    (k) => `reports.analysis.review.${k}`,
  ),
  'wait.priority.normal',
  'wait.priority.high',
  ...['seated', 'moved', 'lapsed', 'declined', 'expired', 'booked'].map((k) => `wait.outcome.${k}`),
  // block B22a: settings screens, groups, days, kinds and catalogue values chosen at runtime
  ...[
    'general',
    'hours',
    'avail',
    'zones',
    'stay',
    'arrival',
    'rules',
    'gtags',
    'rtags',
    'phases',
    'offers',
    'widget',
    'hq',
  ].map((k) => `settings.nav.${k}`),
  ...['general', 'avail', 'stay', 'arrival', 'rules', 'widget', 'hq', 'wed'].map((k) => `settings.sub.${k}`),
  ...['restaurant', 'capacity', 'guest', 'communication', 'organisation'].map((k) => `settings.groups.${k}`),
  ...['1', '2', '3', '4', '5', '6', '7'].flatMap((d) => [`settings.days.long.${d}`, `settings.days.short.${d}`]),
  ...['gtags', 'rtags'].flatMap((k) =>
    ['title', 'add', 'empty', 'intro', 'introTitle'].map((p) => `settings.${k}.${p}`),
  ),
  ...['OFFER', 'PHASE', 'TAG', 'ZONE', 'TABLE', 'COMBINATION'].map((k) => `settings.inUse.${k}_IN_USE`),
  ...['leadMinutes', 'horizonDays', 'onlineMaxParty', 'cancelHours'].map((k) => `settings.avail.${k}.title`),
  ...['widgetAskPhone', 'widgetAskOccasion', 'widgetAskNote', 'widgetAskMarketing', 'widgetShowOffers'].flatMap((k) => [
    `settings.widget.${k}.title`,
    `settings.widget.${k}.hint`,
  ]),
  ...['classic', 'warm', 'modern', 'fresh'].map((k) => `settings.widget.styles.${k}`),
  'settings.widget.headingsOptions.serif',
  'settings.widget.headingsOptions.sans',
  'settings.phases.stages.before',
  'settings.phases.stages.seated',
  ...[
    'check',
    'help',
    'phoneoff',
    'keypad',
    'halfclock',
    'star',
    'hourglass',
    'seatedic',
    'bowl',
    'cloche',
    'icecream',
    'receipt',
    'money',
    'droplet',
  ].map((k) => `settings.phases.icons.${k}`),
  'settings.hours.kinds.close',
  'settings.hours.kinds.amend',
  ...['inherit', 'closed', 'override'].map((k) => `settings.hours.modes.${k}`),
  ...['window', 'wheelchair', 'quiet'].map((k) => `settings.zones.attributes.${k}`),
  // block B22b: e-mails, texts and the message log (register DR-74)
  'settings.nav.emails',
  'settings.nav.messages',
  'settings.sub.emails',
  'settings.sub.messages',
  // FEAT-026 (DR-175): Settings → Marketing sender.
  'settings.nav.mkt',
  'settings.sub.mkt',
  // FEAT-026 P3 (DR-177): the automations' kinds, statuses, channels and panel tabs.
  ...['win_back', 'thank_you', 'birthday', 'gift_card'].map((k) => `mkt.auto.kind.${k}`),
  ...['win_back', 'thank_you'].flatMap((k) => [`mkt.auto.about.${k}`, `mkt.auto.condition.${k}`, `mkt.auto.days.${k}`]),
  ...['off', 'awaiting_approval', 'on'].map((k) => `mkt.auto.status.${k}`),
  ...['email', 'sms', 'email_or_sms'].map((k) => `mkt.auto.channel.${k}`),
  ...['edit', 'preview', 'results'].map((k) => `mkt.auto.tab.${k}`),
  'res.editor.tab.messages',
  ...['reminderEnabled', 'cancellationEmailEnabled', 'waitlistOfferEmailEnabled', 'smsEnabled'].flatMap((k) => [
    `settings.emails.${k}.title`,
    `settings.emails.${k}.hint`,
  ]),
  ...['confirmation', 'request_received', 'request_confirmed', 'reminder', 'cancellation', 'waitlist_offer'].flatMap(
    (k) => [`settings.templates.key.${k}`, `settings.templates.when.${k}`],
  ),
  ...['default', 'organisation', 'location'].map((k) => `settings.templates.source.${k}`),
  ...['nl', 'en'].map((k) => `settings.templates.lang.${k}`),
  ...['name', 'party', 'date', 'time', 'restaurant', 'link', 'minutes'].map((k) => `settings.templates.ph.${k}`),
  ...['email', 'sms'].map((k) => `notify.channel.${k}`),
  ...['queued', 'sent', 'delivered', 'undelivered', 'failed', 'skipped'].map((k) => `notify.status.${k}`),
  ...['no_address', 'turned_off', 'sms_unavailable', 'opted_out', 'replaced', 'cancelled', 'stale'].map(
    (k) => `notify.skip.${k}`,
  ),
  ...['provider_rejected', 'provider_unavailable', 'provider_not_configured', 'undelivered'].map(
    (k) => `notify.error.${k}`,
  ),
  // block B36: SMS errors by their provider (DR-100)
  ...['provider_rejected', 'provider_unavailable', 'provider_not_configured'].map((k) => `notify.errorSms.${k}`),
  ...['open', 'closed'].map((k) => `admin.sms.status.${k}`),
  // block B22c: the HQ area (register DR-75)
  ...['LOCATION_SLUG_TAKEN', 'PUBLIC_SLUG_TAKEN', 'STALE_VERSION'].map((k) => `hq.locations.errors.${k}`),
  // block B37: the public booking and manage pages
  ...['bookable', 'full', 'closed', 'outside'].map((k) => `pub.calendar.day.${k}`),
  ...['expired', 'taken', 'failed'].map((k) => `pub.notice.${k}`),
  ...['DUPLICATE_RESERVATION', 'RATE_LIMITED'].map((k) => `pub.details.errors.${k}`),
  ...['confirmed', 'request', 'cancelled', 'no_show'].map((k) => `pub.manage.status.${k}`),
  ...['invalid', 'expired'].flatMap((k) => [`pub.manage.${k}.title`, `pub.manage.${k}.body`]),
  // block B23: the data import (AIMIG-001..004; DR-101)
  'settings.nav.import',
  'settings.groups.data',
  ...['uploaded', 'analyzing', 'analyzed', 'mapped', 'failed'].map((k) => `settings.import.status.${k}`),
  // block B25: the commit and rollback statuses, figures, reconciliation items and error codes
  ...['committing', 'committed', 'interrupted', 'rolling_back', 'rolled_back', 'rollback_incomplete'].map(
    (k) => `settings.import.status.${k}`,
  ),
  ...['guestsCreated', 'guestsUpdated', 'guestsMerged', 'reservations', 'skipped', 'failed'].map(
    (k) => `settings.import.commit.fig.${k}`,
  ),
  ...['rows', 'guests_created', 'guests_updated', 'guests_merged', 'reservations_created'].map(
    (k) => `settings.import.commit.recon.${k}`,
  ),
  ...['reverted', 'skipped', 'unchanged', 'failed'].map((k) => `settings.import.commit.rollbackFig.${k}`),
  ...[
    'STALE_VERSION',
    'IMPORT_NOT_READY',
    'IMPORT_COMMITTED',
    'IMPORT_BUSY',
    'IMPORT_NOT_INTERRUPTED',
    'IMPORT_DRY_RUN_STALE',
    'IMPORT_SOURCE_ERASED',
    'IMPORT_NOT_COMMITTED',
    'IMPORT_ROLLED_BACK',
    'FORBIDDEN',
  ].map((k) => `settings.import.commit.errors.${k}`),
  ...[
    'unreadable',
    'empty',
    'too_many_rows',
    'too_many_columns',
    'no_records',
    'xml_unsafe',
    'zip_unsafe',
    'file_missing',
  ].map((k) => `settings.import.failure.${k}`),
  ...['off', 'proposed', 'rejected', 'unavailable'].map((k) => `settings.import.ai.${k}`),
  ...['high', 'medium', 'low'].map((k) => `settings.import.level.${k}`),
  ...['type_mismatch', 'sample_invalid', 'unmapped_value', 'low_confidence'].map((k) => `settings.import.issue.${k}`),
  ...['empty', 'integer', 'decimal', 'boolean', 'date', 'time', 'datetime', 'email', 'phone', 'text'].map(
    (k) => `settings.import.type.${k}`,
  ),
  ...[
    'IMPORT_DOC',
    'IMPORT_ZIP',
    'IMPORT_ZIP_EMPTY',
    'IMPORT_BATCH',
    'IMPORT_TYPE',
    'IMPORT_TOO_LARGE',
    'IMPORT_EMPTY',
    'IMPORT_UNAVAILABLE',
    'STALE_VERSION',
    'IMPORT_DUPLICATE_TARGET',
    'IMPORT_UNKNOWN_COLUMN',
    'IMPORT_VALUE_MAPPING',
    'IMPORT_NOT_ANALYZED',
    'IMPORT_FILE_MISSING',
    'IMPORT_BUSY',
    'IMPORT_FAILED',
    'IMPORT_BATCH_COMMITTING',
  ].map((k) => `settings.import.errors.${k}`),
  ...TARGET_FIELD_KEYS.map((k) => `settings.import.fields.${k.replace('.', '_')}`),
  // FEAT-027: statuses, failures, stages, notes, categories and the template match chosen at runtime
  ...['awaiting_consent', 'cancelled', 'validating', 'validated'].map((k) => `settings.import.status.${k}`),
  ...['document_ai_off', 'extraction_failed', 'sql_unsupported'].map((k) => `settings.import.failure.${k}`),
  ...['upload', 'analyse', 'map', 'check', 'import'].map((k) => `settings.import.stages.${k}`),
  // FEAT-027 part 7: the console's AI import (switch state, template status)
  ...['on', 'off', 'turnOn', 'turnOff', 'turnedOn', 'turnedOff'].map((k) => `admin.imports.switch.${k}`),
  ...['active', 'retired'].map((k) => `admin.imports.templates.${k}`),
  ...[
    'sql_statement_skipped',
    'sql_syntax_unsupported',
    'zip_entry_skipped',
    'zip_nested_skipped',
    'document_pages_cut',
    'extraction_field_unsupported',
  ].map((k) => `settings.import.notes.${k}`),
  ...['guests', 'reservations', 'tables', 'zones', 'opening_hours', 'reservation_types', 'other'].map(
    (k) => `settings.import.categories.${k}`,
  ),
  ...['exact', 'partial'].map((k) => `settings.import.template.${k}`),
  'settings.import.ai.template',
  // block B33: Google Reservations (FEAT-009)
  'settings.nav.google',
  'settings.sub.google',
  'settings.groups.integrations',
  'pub.details.errors.GOOGLE_PAUSED',
  ...['deactivated', 'not_set_up', 'sync_problem', 'connected', 'awaiting_google', 'link_available'].map(
    (k) => `settings.google.status.${k}`,
  ),
  ...[
    'deactivated_paused',
    'deactivated_off',
    'not_set_up',
    'sync_problem',
    'connected',
    'awaiting_google',
    'link_available',
  ].map((k) => `settings.google.explain.${k}`),
  ...['no_online_table', 'no_service', 'booking_closed'].map((k) => `settings.google.problem.${k}`),
  ...['1', '2', '3', '4', '5'].map((k) => `settings.google.steps.s${k}`),
  ...['link', 'businessLink', 'e2e'].flatMap((k) => [
    `settings.google.levels.${k}.title`,
    `settings.google.levels.${k}.text`,
  ]),
  ...['matchName', 'matchStreet', 'matchPostcode', 'matchLocality', 'matchPhone', 'mapsUrl', 'placeId'].map(
    (k) => `settings.google.location.${k}`,
  ),
  ...['active', 'paused', 'off'].map((k) => `settings.google.manage.state.${k}`),
  ...['link', 'unknown'].map((k) => `reports.google.origin.${k}`),
  ...['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((k) => `reports.google.day.${k}`),
];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'locales' ? [] : sources(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

const has = (file: unknown, key: string) => {
  const get = (k: string) =>
    k.split('.').reduce<unknown>((o, p) => (o as Record<string, unknown> | undefined)?.[p], file);
  return typeof get(key) === 'string' || typeof get(`${key}_one`) === 'string';
};

describe('locale keys used by the code', () => {
  const used = new Map<string, string>();
  for (const path of sources(SRC)) {
    for (const match of readFileSync(path, 'utf8').matchAll(KEY)) {
      // A permission key (such as settings.modify, block B22a) is not a locale key.
      if ((PERMISSION_KEYS as readonly string[]).includes(match[1]!)) continue;
      used.set(match[1]!, relative(SRC, path));
    }
  }
  for (const key of DYNAMIC) used.set(key, '(dynamic)');

  it('finds the keys of the screens', () => {
    expect(used.size).toBeGreaterThan(80);
  });

  it.each([
    ['nl', nl],
    ['en', en],
  ])('every used key exists in %s', (_name, file) => {
    const missing = [...used].filter(([key]) => !has(file, key)).map(([key, where]) => `${key} (${where})`);
    expect(missing).toEqual([]);
  });

  it('the screens contain no hard-coded user-facing sentences', () => {
    // A JSX text node of two or more words outside {t(...)} is visible text that bypasses the locale files.
    const offenders: string[] = [];
    for (const path of sources(SRC).filter((p) => p.endsWith('.tsx'))) {
      const text = readFileSync(path, 'utf8');
      for (const match of text.matchAll(/>\s*([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'’,.!?]*(?:\s+[A-Za-zÀ-ÿ'’,.!?]+)+)\s*</g)) {
        offenders.push(`${relative(SRC, path)}: ${match[1]}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
