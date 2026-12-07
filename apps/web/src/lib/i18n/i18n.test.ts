import { SUPPORTED_LOCALES } from '@guestit/contracts';
import { IntlMessageFormat } from 'intl-messageformat';
import { describe, expect, it } from 'vitest';
import { createI18n, localeFromBrowser, resources } from './index';

// FEAT-019: one catalogue per supported language, in ICU message syntax
// (register DR-138). CI fails on a missing key, an empty text, a message that
// does not parse, or a placeholder that differs from the Dutch source.

type Catalogue = Record<string, unknown>;
const files = Object.fromEntries(
  Object.entries(resources).map(([lng, value]) => [lng, value.translation as Catalogue]),
) as Record<string, Catalogue>;
const nl = files.nl!;

function keys(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null) return [prefix];
  return Object.entries(value).flatMap(([k, v]) => keys(v, prefix ? `${prefix}.${k}` : k));
}
const get = (file: Catalogue, key: string) =>
  key.split('.').reduce<unknown>((o, p) => (o as Catalogue | undefined)?.[p], file);

interface Node {
  type: number;
  value?: string;
  options?: Record<string, { value: Node[] }>;
  children?: Node[];
}
/** The argument names of an ICU message, and for each plural/select its option keys. */
function shape(message: string, lng: string): string[] {
  const ast = new IntlMessageFormat(message, lng, undefined, { ignoreTag: true }).getAst() as Node[];
  const out: string[] = [];
  const walk = (nodes: Node[]) => {
    for (const node of nodes) {
      if (node.type >= 1 && node.type <= 6 && node.value) out.push(node.value);
      if (node.type === 5 && node.options)
        out.push(`${node.value}:select(${Object.keys(node.options).sort().join(',')})`);
      if (node.type === 6 && node.options) {
        if (!node.options.other) out.push(`${node.value}:plural-without-other`);
        for (const option of Object.values(node.options)) walk(option.value);
      }
      if (node.type === 5 && node.options) for (const option of Object.values(node.options)) walk(option.value);
      if (node.children) walk(node.children);
    }
  };
  walk(ast);
  return [...new Set(out)].sort();
}

describe('locale files', () => {
  it('ships every supported language', () => {
    expect(Object.keys(files).sort()).toEqual([...SUPPORTED_LOCALES].sort());
  });

  it.each(Object.keys(files))('%s contains exactly the keys of Dutch', (lng) => {
    expect(keys(files[lng]).sort()).toEqual(keys(nl).sort());
  });

  it.each(Object.keys(files))('%s has no empty text', (lng) => {
    const file = files[lng]!;
    const empty = keys(file).filter((k) => {
      const v = get(file, k);
      return typeof v !== 'string' || v.trim() === '';
    });
    expect(empty).toEqual([]);
  });
});

describe('ICU messages', () => {
  it.each(Object.keys(files))('every %s message parses and has the placeholders of the Dutch one', (lng) => {
    const file = files[lng]!;
    const wrong: string[] = [];
    for (const key of keys(nl)) {
      try {
        const mine = shape(get(file, key) as string, lng);
        const source = shape(get(nl, key) as string, 'nl');
        // select options must match; plural categories differ per language and only need `other`
        const comparable = (s: string[]) => s.filter((x) => !x.includes(':plural'));
        if (
          JSON.stringify(comparable(mine)) !== JSON.stringify(comparable(source)) ||
          mine.some((x) => x.includes('plural-without-other'))
        ) {
          wrong.push(`${key}: ${mine.join(' ')} ≠ ${source.join(' ')}`);
        }
      } catch (error) {
        wrong.push(`${key}: ${(error as Error).message}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('pluralises with ICU plurals', async () => {
    const i18n = createI18n();
    expect(i18n.t('locations.count', { count: 1 })).toBe('1 locatie');
    expect(i18n.t('locations.count', { count: 3 })).toBe('3 locaties');
    await i18n.changeLanguage('en');
    expect(i18n.t('day.reservations', { count: 1 })).toBe('1 reservation');
    expect(i18n.t('day.reservations', { count: 0 })).toBe('0 reservations');
  });

  it('shows a placeholder written as text literally', () => {
    const i18n = createI18n();
    expect(i18n.t('settings.bx.defaults.text')).toContain('{alternative}');
    expect(i18n.t('settings.bx.defaults.text')).not.toContain("'");
  });
});

describe('i18n instance', () => {
  it('defaults to Dutch and switches to English', async () => {
    const i18n = createI18n();
    expect(i18n.t('auth.signIn.title')).toBe('Inloggen');
    await i18n.changeLanguage('en');
    expect(i18n.t('auth.signIn.title')).toBe('Sign in');
  });

  it('marks the document with the language it starts in and every later one', async () => {
    const i18n = createI18n('de');
    expect(document.documentElement.lang).toBe('de');
    await i18n.changeLanguage('fr');
    expect(document.documentElement.lang).toBe('fr');
    createI18n();
    expect(document.documentElement.lang).toBe('nl');
  });

  it('picks the browser language for public pages, falling back to Dutch', () => {
    expect(localeFromBrowser(['en-GB', 'nl'])).toBe('en');
    expect(localeFromBrowser(['es-ES', 'it'])).toBe('nl');
    expect(localeFromBrowser([])).toBe('nl');
  });
});
