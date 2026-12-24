import type { Locale } from '@guestit/contracts';
import de from './locales/de.json';
import en from './locales/en.json';
import fr from './locales/fr.json';
import nl from './locales/nl.json';

/**
 * Email texts come from the locale files, in the four languages (CLAUDE.md § 7; FEAT-019;
 * decision T17). Placeholders are `{name}`. The same body makes the text part and the HTML part
 * (`layout.ts`), which escapes every value, so no value can inject markup.
 */
export type EmailLocale = Locale;
export type EmailTemplate = keyof typeof nl;

const LOCALES = { nl, en, de, fr } as const;

/** One text of a template, filled; with `null` as values the placeholders stay in it (the HTML layout). */
export function emailText(
  locale: EmailLocale,
  template: EmailTemplate,
  key: string,
  values: Record<string, string> | null,
) {
  const entry = LOCALES[locale][template] as Record<string, string>;
  const text = entry[key];
  if (text === undefined) throw new Error(`missing email text ${locale}.${template}.${key}`);
  if (!values) return text;
  return text.replace(/\{([a-z]+)\}/g, (_match, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`missing value {${name}} for ${locale}.${template}.${key}`);
    return value;
  });
}

/** Every template and key exists in both languages with the same placeholders (checked by a test). */
export const EMAIL_LOCALES = LOCALES;
