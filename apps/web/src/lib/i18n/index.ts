import { DEFAULT_LOCALE, SUPPORTED_LOCALES, type Locale } from '@guestit/contracts';
import i18next, { type i18n } from 'i18next';
import ICU from 'i18next-icu';
import { initReactI18next } from 'react-i18next';
import de from './locales/de.json';
import en from './locales/en.json';
import fr from './locales/fr.json';
import nl from './locales/nl.json';

export const resources = {
  nl: { translation: nl },
  en: { translation: en },
  de: { translation: de },
  fr: { translation: fr },
} as const;

export * from './format';

/**
 * Creates the i18n instance. Every visible string comes from the locale
 * files (decisions B7, T17), written in ICU message syntax with ICU plurals
 * (FEAT-019, register DR-138). Dutch is the default for restaurant staff; the
 * public pages pass the guest's choice or browser language (block B37).
 */
export function createI18n(lng: Locale = DEFAULT_LOCALE): i18n {
  const instance = i18next.createInstance();
  void instance
    .use(ICU)
    .use(initReactI18next)
    .init({
      resources,
      lng,
      fallbackLng: DEFAULT_LOCALE,
      supportedLngs: [...SUPPORTED_LOCALES],
      interpolation: { escapeValue: false },
      initAsync: false,
    });
  // The document language follows the UI language, also the one it starts in
  // (the listener is attached after init, so set it once here as well).
  const mark = (language: string) => {
    if (typeof document !== 'undefined') document.documentElement.lang = language;
  };
  instance.on('languageChanged', mark);
  mark(instance.resolvedLanguage ?? lng);
  return instance;
}

/** Picks a supported locale from browser preferences, falling back to Dutch. */
export function localeFromBrowser(languages: readonly string[]): Locale {
  for (const tag of languages) {
    const base = tag.toLowerCase().split('-')[0];
    if ((SUPPORTED_LOCALES as readonly string[]).includes(base ?? '')) return base as Locale;
  }
  return DEFAULT_LOCALE;
}
