import { addDays, daysBetween, localDateAt } from '@guestit/backend';

/**
 * The online booking window (block B14; SET-001 in part; register DR-65;
 * prototype `validateReservation` lead and horizon). Online only: staff at the
 * counter are not limited. The one implementation both the availability
 * service and the write path (reservations, holds) call.
 *
 *   lead     the arrival is less than `leadMinutes` after now (absolute time,
 *            so a service past midnight is measured correctly);
 *   horizon  the arrival's calendar date is more than `horizonDays` after the
 *            location's today.
 */
export interface BookingWindow {
  leadMinutes: number;
  horizonDays: number;
}

export type BookingWindowReason = 'lead' | 'horizon';

/** The last calendar date online booking is open, in the location's zone. */
export const horizonEnd = (window: BookingWindow, now: Date, timeZone: string): string =>
  addDays(localDateAt(now, timeZone), window.horizonDays);

export function bookingWindowReasons(
  window: BookingWindow,
  now: Date,
  arrival: { date: string; startsAt: Date },
  timeZone: string,
): BookingWindowReason[] {
  const reasons: BookingWindowReason[] = [];
  if (arrival.startsAt.getTime() - now.getTime() < window.leadMinutes * 60_000) reasons.push('lead');
  if (daysBetween(localDateAt(now, timeZone), arrival.date) > window.horizonDays) reasons.push('horizon');
  return reasons;
}
