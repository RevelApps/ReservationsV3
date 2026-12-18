import type { ReservationTypeAvailability, ReservationTypeDay } from '@guestit/contracts';
import type { TFunction } from 'i18next';

/**
 * FEAT-020: where and when a reservation type can be booked, as the staff
 * read it. The server decides (the one constraint engine); these helpers only
 * word the rules and hide a type on a day it is not offered.
 */

/** ISO weekdays, Monday first (the repository convention). */
export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
export const WORKDAYS = [1, 2, 3, 4, 5];
export const WEEKEND = [6, 7];

/** ISO weekday of a calendar date: 1 = Monday … 7 = Sunday. */
export function weekdayOf(date: string): number {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

/** Is the type offered on this date: inside its period (DR-191 (K)) and on its weekday? No days listed = every day. */
export function offeredOn(availability: ReservationTypeAvailability | undefined, date: string): boolean {
  if (!inPeriod(availability, date)) return false;
  const days = availability?.days ?? [];
  return days.length === 0 || days.some((d) => d.weekday === weekdayOf(date));
}

/** DR-191 (K): is the date inside the type's period (both ends inclusive; none = always)? */
export function inPeriod(
  availability: Pick<ReservationTypeAvailability, 'validFrom' | 'validUntil'> | undefined,
  date: string,
): boolean {
  const from = availability?.validFrom;
  const until = availability?.validUntil;
  return (!from || date >= from) && (!until || date <= until);
}

/** The name of a weekday in the language: `short` (Mon) or `long` (Monday). 2024-01-01 was a Monday. */
export function weekdayName(weekday: number, locale: string, width: 'short' | 'long'): string {
  const date = new Date(Date.UTC(2024, 0, weekday, 12));
  return new Intl.DateTimeFormat(locale, { weekday: width, timeZone: 'UTC' }).format(date);
}

const list = (items: string[], locale: string) =>
  new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }).format(items);

/** Days as "Mon to Fri", "Sat and Sun", "Mon, Wed and Fri": three or more in a row become a range. */
export function daysText(t: TFunction, weekdays: number[], locale: string): string {
  const sorted = [...weekdays].sort((a, b) => a - b);
  const runs: number[][] = [];
  for (const day of sorted) {
    const run = runs.at(-1);
    if (run && run.at(-1) === day - 1) run.push(day);
    else runs.push([day]);
  }
  const parts = runs.flatMap((run) =>
    run.length >= 3
      ? [
          t('settings.rtypes.avail.range', {
            from: weekdayName(run[0]!, locale, 'short'),
            to: weekdayName(run.at(-1)!, locale, 'short'),
          }),
        ]
      : run.map((day) => weekdayName(day, locale, 'short')),
  );
  return list(parts, locale);
}

function windowText(t: TFunction, day: Pick<ReservationTypeDay, 'from' | 'until'>): string {
  if (day.from && day.until) return t('settings.rtypes.avail.between', { from: day.from, until: day.until });
  if (day.until) return t('settings.rtypes.avail.until', { time: day.until });
  if (day.from) return t('settings.rtypes.avail.from', { time: day.from });
  return '';
}

/**
 * The one-line summary of the days and times (FEAT-020 item 6): "Mon to Fri
 * until 19:30 · Sat and Sun until 20:00". Days with the same window are
 * grouped. Empty when the type is bookable every day within the services.
 */
export function daysSummary(t: TFunction, availability: ReservationTypeAvailability, locale: string): string {
  if (availability.days.length === 0) return '';
  const groups: { key: string; day: ReservationTypeDay; weekdays: number[] }[] = [];
  for (const day of [...availability.days].sort((a, b) => a.weekday - b.weekday)) {
    const key = `${day.from ?? ''}|${day.until ?? ''}`;
    const group = groups.find((g) => g.key === key);
    if (group) group.weekdays.push(day.weekday);
    else groups.push({ key, day, weekdays: [day.weekday] });
  }
  if (groups.length === 1 && groups[0]!.weekdays.length === 7 && groups[0]!.key === '|') return '';
  return groups
    .map((g) => [daysText(t, g.weekdays, locale), windowText(t, g.day)].filter(Boolean).join(' '))
    .join(' · ');
}

/** The zones by name, or '' for every zone. */
export function zonesSummary(
  availability: ReservationTypeAvailability,
  zones: { id: string; name: string }[],
  locale: string,
): string {
  if (availability.zoneIds.length === 0) return '';
  const names = zones.filter((z) => availability.zoneIds.includes(z.id)).map((z) => z.name);
  return names.length ? list(names, locale) : '';
}

/** Days and zones in one line, for the list and for a refused booking: what the type allows. */
export function availabilitySummary(
  t: TFunction,
  availability: ReservationTypeAvailability,
  zones: { id: string; name: string }[],
  locale: string,
): string {
  const zoneText = zonesSummary(availability, zones, locale);
  return [
    periodSummary(t, availability),
    daysSummary(t, availability, locale),
    zoneText ? t('settings.rtypes.avail.inZones', { zones: zoneText }) : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** All seven days with no window are the same as no day rule: stored as none. */
export function normalised(availability: ReservationTypeAvailability): ReservationTypeAvailability {
  const days = [...availability.days].sort((a, b) => a.weekday - b.weekday);
  const plain = days.length === 7 && days.every((d) => d.from === null && d.until === null);
  return {
    zoneIds: availability.zoneIds,
    days: plain ? [] : days,
    // DR-191 (K): always sent, so clearing a date clears it.
    validFrom: availability.validFrom || null,
    validUntil: availability.validUntil || null,
  };
}

/** A window whose first arrival is not before its last one. */
export function badWindow(day: Pick<ReservationTypeDay, 'from' | 'until'>): boolean {
  return day.from !== null && day.until !== null && day.from >= day.until;
}

/** DR-191 (K): the period in words, or empty without one. */
function periodSummary(t: TFunction, availability: ReservationTypeAvailability): string {
  const from = availability.validFrom;
  const until = availability.validUntil;
  if (from && until) return t('settings.rtypes.period.between', { from, until });
  if (from) return t('settings.rtypes.period.from', { from });
  if (until) return t('settings.rtypes.period.until', { until });
  return '';
}
