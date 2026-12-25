import type { BookingStatus, Reservation } from '@guestit/contracts';
import type { TFunction } from 'i18next';
import { ApiError, NetworkError } from '../../lib/api/client';
import { errorKey } from '../../lib/api/messages';

/** Pill colours as in the prototype (ST): confirmed positive, request caution, cancelled neutral, no-show negative. */
export const BOOKING_PILL: Record<BookingStatus, string> = {
  confirmed: 'pos',
  request: 'cau',
  cancelled: 'neu',
  no_show: 'neg',
};

const WEEK = 7 * 24 * 60 * 60_000;

/** ZC item 2: a week of option from now, never past the arrival. */
export function optionUntilFor(r: Pick<Reservation, 'startAt'>, now: number): string {
  return new Date(Math.min(now + WEEK, Date.parse(r.startAt))).toISOString();
}

/** ZC item 2: whether a reservation's option has run out at `now`. */
export function optionExpired(r: Pick<Reservation, 'optionUntil'>, now: number): boolean {
  return !!r.optionUntil && Date.parse(r.optionUntil) <= now;
}

/** The status pill's text; a late cancellation (ZC item 1) says so. */
export function bookingLabel(t: TFunction, r: Pick<Reservation, 'bookingStatus' | 'cancelledLate'>): string {
  if (r.bookingStatus === 'cancelled' && r.cancelledLate) return t('res.booking.cancelledLate');
  return t(`res.booking.${r.bookingStatus}`);
}

/** The block colour in the time matrix (the prototype's blokKlasse). */
export function blockClass(r: Reservation): string {
  if (r.bookingStatus === 'cancelled') return 'gean';
  if (r.bookingStatus === 'no_show') return 'no';
  if (r.visitStatus === 'done') return 'done';
  if (r.visitStatus === 'seated' || r.visitStatus === 'arrived') return 'arr';
  if (r.bookingStatus === 'request') return 'aanv';
  if (r.source === 'walkin') return 'walk';
  return 'bev';
}

/**
 * Where a booking came from (block B33; FEAT-009 P2, § 5 item 4; DR-96): a
 * Google booking says through which route — the reservation link (online,
 * detail `link`, or `google` from block B37) or "channel unknown" when staff
 * marked it by hand. Every other source is its plain name.
 */
export function originLabel(t: TFunction, r: Pick<Reservation, 'source' | 'sourceDetail' | 'channel'>): string {
  // A walk-in the POS reported (block B35; DR-99 c).
  if (r.source === 'walkin' && r.sourceDetail === 'pos') return t('res.origin.walkinPos');
  if (r.source !== 'google') return t(`res.source.${r.source}`);
  const viaLink = r.channel === 'online' && (r.sourceDetail === 'link' || r.sourceDetail === 'google');
  return t(viaLink ? 'res.origin.googleLink' : 'res.origin.googleUnknown');
}

/** The codes staff may waive with reservation.overbook and a reason (CAP-007; FEAT-020 the type's rules). */
export const OVERRIDABLE = [
  'outside-service',
  'arrival-cap',
  'service-cap',
  'type-day',
  'type-time',
  'type-zone',
  'service-zone',
  'blocked',
  'type-period',
  // DR-207: the screens ask which table goes with it (JoinTables) instead of a reason.
  'too-small',
] as const;
export type OverridableCode = (typeof OVERRIDABLE)[number];

export interface Problem {
  /** Translated messages, one per refusal reason. */
  messages: string[];
  /** 422 ambiguous-local-time: the two readings to choose from (ADR 0016). */
  ambiguous: ApiError['options'];
  /** Every reason can be waived by staff with reservation.overbook. */
  overridable: OverridableCode[];
  /** The detail codes of the refusal (FEAT-020: a type rule names what the type allows). */
  codes?: string[];
}

/**
 * What a refused change says, in the user's language: the stable error code
 * and the detail codes of the error envelope, never the server's English
 * message. Unknown codes fall back to the general message of the status.
 */
export function describeProblem(error: unknown, t: TFunction): Problem {
  const none: Problem = { messages: [], ambiguous: [], overridable: [] };
  if (error instanceof NetworkError || !(error instanceof ApiError)) return { ...none, messages: [t(errorKey(error))] };
  if (error.code === 'ambiguous-local-time') {
    return { ...none, messages: [t('res.problem.ambiguous')], ambiguous: error.options };
  }
  // A field-specific text wins (block B18: "walkins/off" next to the waitlist's "off").
  const codes = [
    ...new Set(
      error.details.map((d) =>
        t(`res.problem.codes.${d.field}/${d.code}`, { defaultValue: '' }) !== '' ? `${d.field}/${d.code}` : d.code,
      ),
    ),
  ];
  const known = codes.filter((code) => t(`res.problem.codes.${code}`, { defaultValue: '' }) !== '');
  const messages = known.map((code) => t(`res.problem.codes.${code}`));
  const general = t(`res.problem.errors.${error.code}`, { defaultValue: '' });
  if (messages.length === 0 || error.code === 'STALE_VERSION') messages.unshift(general || t(errorKey(error)));
  const overridable =
    codes.length > 0 && codes.every((code) => (OVERRIDABLE as readonly string[]).includes(code))
      ? (codes as OverridableCode[])
      : [];
  return { messages, ambiguous: [], overridable, codes };
}

/**
 * FEAT-023 (register DR-160 b): the name as the team sees it — `Mrs Bakker`,
 * `Fam. de Vries`, `Aegon (Jan Jansen)` for a company; without a salutation
 * the name as it is. Null when the booking has no contact.
 */
export function guestLabel(t: TFunction, guest: Reservation['guest'] | undefined): string | null {
  if (!guest) return null;
  const { salutation, companyName, lastName, name } = guest;
  if (salutation === 'company') return companyName ? `${companyName} (${name})` : name;
  if (salutation) return `${t(`res.salutation.${salutation}`)} ${lastName ?? name}`;
  return name;
}
