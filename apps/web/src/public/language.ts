import { DEFAULT_LOCALE, type Locale, pickLocale } from '@guestit/contracts';

/**
 * The first language of the guest pages (FEAT-019 item 2): the embed's `lang`
 * parameter, else the language this guest chose before in this browser, else
 * the browser's language, else the location's default language — known only
 * once the location has loaded, so the page starts in Dutch and switches then.
 */
export type LanguageSource = 'link' | 'memory' | 'browser' | 'location';

export function initialGuestLanguage(
  search: string,
  remembered: Locale | null,
  browser: readonly string[],
): { locale: Locale; source: LanguageSource } {
  const fromLink = pickLocale([new URLSearchParams(search).get('lang') ?? '']);
  if (fromLink) return { locale: fromLink, source: 'link' };
  if (remembered) return { locale: remembered, source: 'memory' };
  const fromBrowser = pickLocale(browser);
  if (fromBrowser) return { locale: fromBrowser, source: 'browser' };
  return { locale: DEFAULT_LOCALE, source: 'location' };
}

let source: LanguageSource = 'location';
export const guestLanguage = {
  source: () => source,
  set: (next: LanguageSource) => {
    source = next;
  },
};
