import type { Locale } from '@guestit/contracts';
import { localeTag } from '@guestit/contracts';

/** The report periods: the last 7, 30, 90 or 365 business dates up to today (block B21a). */
export const PERIODS = [7, 30, 90, 365] as const;
export type Period = (typeof PERIODS)[number];

const tag = (locale: Locale) => localeTag(locale);

export function number(value: number, locale: Locale, digits = 0): string {
  return new Intl.NumberFormat(tag(locale), { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(
    value,
  );
}

/** A share 0–1 as a percentage. */
export function percent(share: number, locale: Locale, digits = 1): string {
  return new Intl.NumberFormat(tag(locale), {
    style: 'percent',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(share);
}
