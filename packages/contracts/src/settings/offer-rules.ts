/**
 * When an offer applies (SET-004; block B22a; DR-73 c; the prototype's
 * geldigeAanbiedingen). Pure: the one rule, used by the api for staff and
 * online bookings and by the public booking page (block B37) to list the
 * offers of the chosen time. It lives in the contracts package so both use
 * the same code; the server still checks every booking.
 *
 * - active and not archived; online bookings also need `online`;
 * - the arrival's local date inside validFrom–validTo (both inclusive);
 * - its ISO weekday among `weekdays` (empty = every day);
 * - its local time inside fromTime–toTime, both inclusive; a window that
 *   passes midnight (to before from) covers the evening and the early
 *   morning, and the early part counts for the business date before (an
 *   arrival at 00:30 belongs to the evening's weekday);
 * - the party inside minParty–maxParty (null = no maximum).
 */
export interface OfferRule {
  weekdays: number[];
  fromTime: string | null;
  toTime: string | null;
  minParty: number;
  maxParty: number | null;
  validFrom: string | null;
  validTo: string | null;
  active: boolean;
  online: boolean;
  archived: boolean;
}

export interface OfferBooking {
  /** The arrival's local calendar date and time (HH:MM) in the location's zone. */
  date: string;
  time: string;
  partySize: number;
  channel: 'online' | 'counter';
}

export type OfferRefusal = 'inactive' | 'not-online' | 'dates' | 'weekday' | 'time' | 'party';

/** Null when the offer applies; otherwise the first reason it does not. */
export function offerRefusal(offer: OfferRule, booking: OfferBooking): OfferRefusal | null {
  if (!offer.active || offer.archived) return 'inactive';
  if (booking.channel === 'online' && !offer.online) return 'not-online';
  const minutes = toMinutes(booking.time);
  // The arrival's day for the weekday and date rules: an early-morning arrival inside a window that passed
  // midnight belongs to the evening before.
  let day = booking.date;
  if (offer.fromTime !== null && offer.toTime !== null) {
    const from = toMinutes(offer.fromTime);
    const to = toMinutes(offer.toTime);
    if (from <= to) {
      if (minutes < from || minutes > to) return 'time';
    } else {
      if (minutes < from && minutes > to) return 'time';
      if (minutes <= to) day = addDays(booking.date, -1);
    }
  }
  if (offer.validFrom !== null && day < offer.validFrom) return 'dates';
  if (offer.validTo !== null && day > offer.validTo) return 'dates';
  if (offer.weekdays.length > 0 && !offer.weekdays.includes(isoWeekday(day))) return 'weekday';
  if (booking.partySize < offer.minParty) return 'party';
  if (offer.maxParty !== null && booking.partySize > offer.maxParty) return 'party';
  return null;
}

/** Still bookable on or after `today` (the public page lists these). */
export function offerCurrent(offer: OfferRule, today: string): boolean {
  return offer.active && !offer.archived && (offer.validTo === null || offer.validTo >= today);
}

function toMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number) as [number, number];
  return h * 60 + m;
}

/** A YYYY-MM-DD date plus whole days (calendar arithmetic, no zone involved). */
function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** ISO weekday of a calendar date: 1 = Monday … 7 = Sunday. */
export function isoWeekday(date: string): number {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}
