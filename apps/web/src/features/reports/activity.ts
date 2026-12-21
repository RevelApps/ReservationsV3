import type { ActivityChange, ActivityEntry, ActivityKind, ActivityQuery, Locale } from '@guestit/contracts';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { api } from '../../lib/api/endpoints';
import { formatBusinessDate, formatBusinessDateShort } from '../../lib/i18n';
import { useScope } from '../reservations/queries';

/**
 * The activity log (FEAT-016; register DR-141, DR-150): the data and the words
 * of an entry, shared by Reports → Log and the panel's History tab. The server
 * resolves the names and values; this file only words them in the staff
 * member's language.
 */

export type ActivityFilter = Omit<ActivityQuery, 'format' | 'cursor' | 'limit'>;
const PAGE = 100;

export function useActivity(filter: ActivityFilter, enabled = true) {
  const scope = useScope();
  return useInfiniteQuery({
    queryKey: ['activity', scope.locationId, filter],
    queryFn: ({ pageParam }) => api.activity(scope, { ...filter, limit: PAGE, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled,
  });
}

export function useActivityPeople(from: string, to: string) {
  const scope = useScope();
  return useQuery({
    queryKey: ['activity', scope.locationId, 'people', from, to],
    queryFn: () => api.activityPeople(scope, from, to),
  });
}

/** Titles of the actions that are one thing whatever they change. */
const ACTION_TITLE: Record<string, string> = {
  'reservation.create': 'created',
  'reservation.imported': 'imported',
  'reservation.cancel': 'cancelled',
  'reservation.no_show': 'noShow',
  'reservation.restore': 'restored',
  'reservation.confirm': 'confirmed',
  'reservation.visit': 'visit',
  'reservation.auto_checkout': 'checkout',
  'reservation.import_voided': 'voided',
  'reservation.type_changed': 'type',
  'reservation.phase': 'phase',
  'reservation.lock': 'locked',
  'reservation.unlock': 'unlocked',
  'reservation.relocated': 'relocated',
  'reservation.hidden': 'hidden',
  'reservation.confirmation_resent': 'resent',
  'reservation.agreement_added': 'agreementAdded',
  'reservation.agreement_used': 'agreementUsed',
  'reservation.agreement_removed': 'agreementRemoved',
  'reservation.option_set': 'optionSet',
  'reservation.option_cleared': 'optionCleared',
  'capacity.override': 'override',
};

/** A save that changed one of these fields is titled after it, in this order. */
const FIELD_TITLE = ['table', 'zone', 'time', 'date', 'duration', 'partySize', 'status', 'visit'] as const;

/** The entry's title: "Table changed", "Cancelled by the guest (self-service)", "Reservation created". */
export function entryTitle(t: TFunction, entry: ActivityEntry): string {
  if (entry.action === 'reservation.cancel' && entry.actor.type === 'guest') return t('activity.title.cancelledGuest');
  const byAction = ACTION_TITLE[entry.action];
  if (byAction) return t(`activity.title.${byAction}`);
  if (entry.action !== 'reservation.update') return t('activity.title.other');
  const fields = new Set(entry.changes.map((c) => c.field));
  const field = FIELD_TITLE.find((f) => fields.has(f));
  return t(`activity.title.${field ?? 'details'}`);
}

/** Fields whose value is never shown (free text, personal data): only that they changed. */
const UNSHOWN = new Set(['note', 'occasion', 'contact', 'sourceDetail', 'deposit', 'guest', 'locked']);

/** One value as staff read it. */
export function valueText(t: TFunction, field: string, value: ActivityChange['from'], locale: Locale): string {
  if (value === null) return '—';
  if (Array.isArray(value)) {
    if (value.length === 0) return '—';
    if (field === 'override')
      return value.map((code) => t(`res.problem.codes.${code}`, { defaultValue: code })).join(', ');
    return value.join(', ');
  }
  switch (field) {
    case 'status':
      return t(`res.booking.${String(value)}`, { defaultValue: String(value) });
    case 'visit':
      return t(`res.visit.${String(value)}`, { defaultValue: String(value) });
    case 'source':
      return t(`res.source.${String(value)}`, { defaultValue: String(value) });
    case 'language':
      return t(`language.${String(value)}`, { defaultValue: String(value) });
    case 'channel':
      return t(`activity.channel.${String(value)}`, { defaultValue: String(value) });
    case 'date':
      return typeof value === 'string' ? formatBusinessDate(value, locale) : String(value);
    case 'option': {
      // ZC item 2: "2026-09-22 14:00" (the location's wall clock) as the day in words and the time.
      const [day, time] = String(value).split(' ');
      return day && time ? `${formatBusinessDate(day, locale)} ${time}` : String(value);
    }
    case 'duration':
      return t('res.field.minutes', { count: Number(value) });
    default:
      return String(value);
  }
}

/**
 * What changed, one line: "via Website" for a new reservation, "Confirmed →
 * Cancelled" under a title that names the field, "time 19:00 → 19:30 · table
 * T4 → T7" when one save changed more, "note changed" for free text.
 */
export function changeText(t: TFunction, entry: ActivityEntry, locale: Locale): string {
  if (entry.kinds[0] === 'new') {
    const source = entry.changes.find((c) => c.field === 'source')?.to;
    return source ? t('activity.via', { source: valueText(t, 'source', source, locale) }) : '';
  }
  if (entry.action === 'reservation.lock' || entry.action === 'reservation.unlock') return '';
  const single = entry.changes.length === 1;
  return entry.changes
    .map((c) => {
      const label = t(`activity.field.${c.field}`, { defaultValue: c.field });
      if (UNSHOWN.has(c.field) || (c.from === null && c.to === null)) return t('activity.changed', { field: label });
      if (c.field === 'override') return valueText(t, c.field, c.to, locale);
      const pair = `${valueText(t, c.field, c.from, locale)} → ${valueText(t, c.field, c.to, locale)}`;
      return single ? pair : `${label} ${pair}`;
    })
    .join(' · ');
}

/** Who: the staff member's name, "Guest via Google", "System". */
export function actorText(t: TFunction, entry: ActivityEntry): string {
  const { actor } = entry;
  if (actor.type === 'guest') return t(`activity.actor.${actor.via ?? 'guest'}`);
  if (actor.type === 'system') return t('activity.actor.system');
  if (actor.type === 'import') return t('activity.actor.import');
  const name = actor.name ?? t('activity.actor.staff');
  return actor.viaHq ? t('activity.actor.viaHq', { name }) : name;
}

/** The reservation as it is now: "Okonkwo · 18:30 · 2p · T4", the date when it is not the entry's day. */
export function reservationText(t: TFunction, entry: ActivityEntry, locale: Locale, entryDate: string): string {
  const r = entry.reservation;
  if (!r) return t('activity.reservationGone');
  return [
    r.guestName ?? t('res.noName'),
    r.date === entryDate ? r.time : `${formatBusinessDateShort(r.date, locale, entryDate)} ${r.time}`,
    t('activity.party', { count: r.partySize }),
    ...(r.table ? [r.table] : []),
  ].join(' · ');
}

export const KIND_FILTERS: ('all' | ActivityKind)[] = ['all', 'new', 'table', 'time', 'status', 'other'];
