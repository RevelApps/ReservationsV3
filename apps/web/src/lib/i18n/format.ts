import { LOCALE_TAGS, type Locale } from '@guestit/contracts';

/**
 * Dates, times and amounts through Intl (block B16; decision B7). Every
 * restaurant date is a local business date in the location's IANA zone,
 * never the browser's or the server's zone (ADR 0016).
 */
export const localeTag = (locale: Locale) => LOCALE_TAGS[locale];

/** A calendar date (YYYY-MM-DD) in the given zone at the given instant. */
export function businessDate(instant: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Adds whole days to a YYYY-MM-DD date (calendar arithmetic, no zone involved). */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const next = new Date(Date.UTC(y, m - 1, d + days));
  return next.toISOString().slice(0, 10);
}

export function isBusinessDate(value: string | null | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** "zaterdag 19 september 2026" / "Saturday 19 September 2026". */
export function formatBusinessDate(date: string, locale: Locale): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Intl.DateTimeFormat(LOCALE_TAGS[locale], {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

/** The date where a phone has little room: "wo 25 nov" / "Wed 25 Nov", with the year only in another year. */
export function formatBusinessDateShort(date: string, locale: Locale, today: string): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Intl.DateTimeFormat(LOCALE_TAGS[locale], {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(date.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }),
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

/** A business date in a compact header: "ma 28" / "Mon 28" (block B22c week strip). */
export function formatDayShort(date: string, locale: Locale): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Intl.DateTimeFormat(LOCALE_TAGS[locale], { weekday: 'short', day: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m - 1, d)),
  );
}

/** A time of day of an instant in the location's zone ("20:30"). */
export function formatTime(instant: Date | string, locale: Locale, timeZone: string): string {
  return new Intl.DateTimeFormat(LOCALE_TAGS[locale], { hour: '2-digit', minute: '2-digit', timeZone }).format(
    typeof instant === 'string' ? new Date(instant) : instant,
  );
}

/** Date and time of an instant, for lists like active sessions. */
export function formatDateTime(instant: Date | string, locale: Locale, timeZone?: string): string {
  return new Intl.DateTimeFormat(LOCALE_TAGS[locale], { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(
    typeof instant === 'string' ? new Date(instant) : instant,
  );
}

/** An amount in minor units ("€ 12,50" / "€12.50"). */
export function formatMoney(minorUnits: number, currency: string, locale: Locale): string {
  return new Intl.NumberFormat(LOCALE_TAGS[locale], { style: 'currency', currency }).format(minorUnits / 100);
}
