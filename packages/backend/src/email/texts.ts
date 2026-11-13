import en from './locales/en.json';
import nl from './locales/nl.json';

/**
 * Email texts come from the locale files, Dutch and English (CLAUDE.md § 7;
 * decision T17). Placeholders are `{name}`; emails are plain text, so no
 * value can inject markup.
 */
export type EmailLocale = 'nl' | 'en';
export type EmailTemplate = keyof typeof nl;

const LOCALES = { nl, en } as const;

export function emailText(locale: EmailLocale, template: EmailTemplate, key: string, values: Record<string, string>) {
  const entry = LOCALES[locale][template] as Record<string, string>;
  const text = entry[key];
  if (text === undefined) throw new Error(`missing email text ${locale}.${template}.${key}`);
  return text.replace(/\{([a-z]+)\}/g, (_match, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`missing value {${name}} for ${locale}.${template}.${key}`);
    return value;
  });
}

/** Every template and key exists in both languages with the same placeholders (checked by a test). */
export const EMAIL_LOCALES = LOCALES;
