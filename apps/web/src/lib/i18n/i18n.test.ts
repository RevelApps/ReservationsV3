import { describe, expect, it } from 'vitest';
import { createI18n, localeFromBrowser } from './index';
import en from './locales/en.json';
import nl from './locales/nl.json';

function keys(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null) return [prefix];
  return Object.entries(value).flatMap(([k, v]) => keys(v, prefix ? `${prefix}.${k}` : k));
}

describe('locale files', () => {
  it('Dutch and English contain exactly the same keys', () => {
    expect(keys(en).sort()).toEqual(keys(nl).sort());
  });

  it('no translation is empty', () => {
    for (const [name, file] of Object.entries({ nl, en })) {
      const empty = keys(file).filter((k) => {
        const v = k.split('.').reduce<unknown>((o, p) => (o as Record<string, unknown>)[p], file);
        return typeof v !== 'string' || v.trim() === '';
      });
      expect(empty, name).toEqual([]);
    }
  });
});

describe('i18n instance', () => {
  it('defaults to Dutch and switches to English', async () => {
    const i18n = createI18n();
    expect(i18n.t('placeholder.staffTitle')).toBe('Werkplek');
    await i18n.changeLanguage('en');
    expect(i18n.t('placeholder.staffTitle')).toBe('Workspace');
  });

  it('picks the browser language for public pages, falling back to Dutch', () => {
    expect(localeFromBrowser(['en-GB', 'nl'])).toBe('en');
    expect(localeFromBrowser(['de-DE', 'fr'])).toBe('nl');
    expect(localeFromBrowser([])).toBe('nl');
  });
});
