import { z } from 'zod';

/**
 * Supported UI and message languages: Dutch, English, German and French; the
 * guest chooses (decision B7 as changed by handover-003 CHG-002, FEAT-019).
 * Dutch is the default when nothing else is known.
 */
export const SUPPORTED_LOCALES = ['nl', 'en', 'de', 'fr'] as const;
export const Locale = z.enum(SUPPORTED_LOCALES);
export type Locale = z.infer<typeof Locale>;
export const DEFAULT_LOCALE: Locale = 'nl';

/** The BCP 47 tag used to format dates, times, numbers and money per language. */
export const LOCALE_TAGS: Record<Locale, string> = { nl: 'nl-NL', en: 'en-GB', de: 'de-DE', fr: 'fr-FR' };

/** The formatting tag for a language; unknown values format as Dutch. */
export function localeTag(locale: string | null | undefined): string {
  return LOCALE_TAGS[(locale ?? '') as Locale] ?? LOCALE_TAGS[DEFAULT_LOCALE];
}

/** Picks a supported language from a list of language tags (browser or Accept-Language order). */
export function pickLocale(tags: readonly string[]): Locale | null {
  for (const tag of tags) {
    const base = tag.trim().toLowerCase().split(/[-_;]/)[0] ?? '';
    if ((SUPPORTED_LOCALES as readonly string[]).includes(base)) return base as Locale;
  }
  return null;
}
