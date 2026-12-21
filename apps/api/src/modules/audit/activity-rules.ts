import type { ActivityChange, ActivityKind, ActivityValue, ActivityVia } from '@guestit/contracts';
import { toLocal } from '@guestit/backend';

/**
 * How an audit event of a reservation reads in the activity log (FEAT-016;
 * register DR-141, DR-150). One audit event is one entry (AC-1): a change of
 * time and table in one save is one entry that belongs to both kinds.
 *
 * The audit row keeps ids and codes (block B07); names are looked up when the
 * log is read. Free text (note, occasion, source detail, a reason) is never
 * shown, only that it changed (decision B9: no personal data in the log).
 */

/** The audit fields of a reservation and how the log names them. */
export const FIELD: Record<string, string> = {
  startAt: 'time',
  businessDate: 'date',
  durationMinutes: 'duration',
  partySize: 'partySize',
  seatId: 'table',
  zoneId: 'zone',
  bookingStatus: 'status',
  visitStatus: 'visit',
  reservationTypeId: 'type',
  phaseId: 'phase',
  offerId: 'offer',
  guestId: 'guest',
  tags: 'tags',
  hasNote: 'note',
  hasOccasion: 'occasion',
  hasContact: 'contact',
  language: 'language',
  source: 'source',
  sourceDetail: 'sourceDetail',
  channel: 'channel',
  deposit: 'deposit',
  locked: 'locked',
  // ZC item 2: the option's deadline, set, lifted or brought back to a new arrival.
  optionUntil: 'option',
};

/** Fields whose value is not shown, only that it changed. */
const HIDDEN = new Set(['note', 'occasion', 'contact', 'sourceDetail', 'deposit']);

/** Bookkeeping inside an audit row that is not a change of the reservation. */
export const META_KEYS = ['basis', 'planId', 'assignmentId', 'state', 'leftAt'];

/** `reservation.update` fields per kind; a field outside these is "other". */
export const UPDATE_FIELDS: Record<Exclude<ActivityKind, 'new' | 'other'>, string[]> = {
  table: ['seatId', 'zoneId'],
  time: ['startAt', 'businessDate', 'durationMinutes', 'partySize'],
  status: ['bookingStatus', 'visitStatus', 'optionUntil'],
};

/** Actions that are one kind whatever they change. `reservation.update` is decided by its fields. */
export const ACTION_KIND: Record<string, ActivityKind> = {
  'reservation.create': 'new',
  'reservation.imported': 'new',
  'reservation.lock': 'table',
  'reservation.unlock': 'table',
  // FEAT-013: a reservation moved because its zone closed.
  'reservation.relocated': 'table',
  'reservation.cancel': 'status',
  'reservation.no_show': 'status',
  'reservation.restore': 'status',
  'reservation.confirm': 'status',
  'reservation.visit': 'status',
  'reservation.auto_checkout': 'status',
  'reservation.import_voided': 'status',
  // FEAT-024 P5: "Delete" hid a cancelled reservation from the day lists.
  'reservation.hidden': 'status',
  // ZC item 2: a reservation put under option, or its option lifted.
  'reservation.option_set': 'status',
  'reservation.option_cleared': 'status',
  'reservation.confirmation_resent': 'other',
  'reservation.agreement_added': 'other',
  'reservation.agreement_used': 'other',
  'reservation.agreement_removed': 'other',
};

const KIND_ORDER: ActivityKind[] = ['new', 'table', 'time', 'status', 'other'];

/** The kinds of one entry, the main one first. */
export function kindsOf(action: string, after: Record<string, unknown> | null): ActivityKind[] {
  if (action !== 'reservation.update') return [ACTION_KIND[action] ?? 'other'];
  const keys = Object.keys(after ?? {}).filter((key) => !META_KEYS.includes(key));
  const kinds = new Set<ActivityKind>();
  for (const key of keys) {
    const kind = (Object.keys(UPDATE_FIELDS) as (keyof typeof UPDATE_FIELDS)[]).find((k) =>
      UPDATE_FIELDS[k].includes(key),
    );
    kinds.add(kind ?? 'other');
  }
  if (kinds.size === 0) kinds.add('other');
  return KIND_ORDER.filter((kind) => kinds.has(kind));
}

/** Names looked up for the ids in the page's audit rows. */
export interface Lookups {
  seats: Map<string, string>;
  zones: Map<string, string>;
  types: Map<string, string>;
  phases: Map<string, string>;
  offers: Map<string, string>;
  guests: Map<string, string | null>;
}

/** Every id a row refers to, per lookup, so one query per table resolves a whole page. */
export function idsOf(rows: { before: Record<string, unknown> | null; after: Record<string, unknown> | null }[]) {
  const ids = {
    seats: new Set<string>(),
    zones: new Set<string>(),
    types: new Set<string>(),
    phases: new Set<string>(),
    offers: new Set<string>(),
    guests: new Set<string>(),
  };
  const add = (set: Set<string>, value: unknown) => {
    if (typeof value === 'string' && value) set.add(value);
  };
  for (const row of rows) {
    for (const json of [row.before, row.after]) {
      if (!json) continue;
      add(ids.seats, json.seatId);
      add(ids.zones, json.zoneId);
      add(ids.types, json.reservationTypeId);
      add(ids.phases, json.phaseId);
      add(ids.offers, json.offerId);
      add(ids.guests, json.guestId);
    }
  }
  return ids;
}

/** The changes an entry shows, old → new, with names and local times. */
export function changesOf(
  action: string,
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
  lookups: Lookups,
  timeZone: string,
): ActivityChange[] {
  const value = (key: string, raw: unknown): ActivityValue => {
    if (raw === null || raw === undefined) return null;
    const field = FIELD[key] ?? key;
    if (HIDDEN.has(field)) return null;
    const name = (map: Map<string, string | null>) => (typeof raw === 'string' ? (map.get(raw) ?? null) : null);
    switch (key) {
      case 'startAt':
        return typeof raw === 'string' ? toLocal(new Date(raw), timeZone).time : null;
      case 'optionUntil': {
        // ZC item 2: the local day and time ("2026-09-22 14:00"); the log words the day.
        if (typeof raw !== 'string') return null;
        const local = toLocal(new Date(raw), timeZone);
        return `${local.date} ${local.time}`;
      }
      case 'seatId':
        return name(lookups.seats);
      case 'zoneId':
        return name(lookups.zones);
      case 'reservationTypeId':
        return name(lookups.types);
      case 'phaseId':
        return name(lookups.phases);
      case 'offerId':
        return name(lookups.offers);
      case 'guestId':
        return name(lookups.guests);
      default:
        if (Array.isArray(raw)) return raw.map(String);
        return typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean' ? raw : null;
    }
  };
  const change = (key: string): ActivityChange => ({
    field: FIELD[key] ?? key,
    from: value(key, before?.[key]),
    to: value(key, after?.[key]),
  });

  switch (action) {
    case 'reservation.create':
    case 'reservation.imported':
      // How it came in ("via Website", "via Walk-in"); the rest is the reservation itself.
      return after?.source ? [{ field: 'source', from: null, to: value('source', after.source) }] : [];
    case 'reservation.update':
    case 'reservation.type_changed':
    case 'reservation.phase':
    case 'reservation.relocated': {
      const keys = Object.keys(after ?? {}).filter((key) => !META_KEYS.includes(key));
      return keys.map(change);
    }
    case 'reservation.cancel':
    case 'reservation.no_show':
    case 'reservation.restore':
    case 'reservation.confirm':
    case 'reservation.import_voided':
      return [change('bookingStatus')];
    case 'reservation.visit':
    case 'reservation.auto_checkout':
      return [change('visitStatus')];
    case 'reservation.lock':
    case 'reservation.unlock':
      return [change('locked')];
    case 'reservation.option_set':
    case 'reservation.option_cleared':
      return [change('optionUntil')];
    case 'capacity.override':
      // The rules booked past; the reason is free text and stays out of the log.
      return [{ field: 'override', from: null, to: Array.isArray(after?.codes) ? after.codes.map(String) : null }];
    default:
      return [];
  }
}

/**
 * How a guest reached the change: a booking through the booking page or the
 * widget, or Google; a cancellation through the link in the confirmation e-mail.
 */
export function viaOf(actorType: string, action: string, after: Record<string, unknown> | null): ActivityVia | null {
  if (actorType !== 'guest') return null;
  if (action === 'reservation.create') return after?.source === 'google' ? 'google' : 'website';
  return 'email';
}
