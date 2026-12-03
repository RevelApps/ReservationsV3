import { describe, expect, it } from 'vitest';
import { EXPORT_LOCALES, exportHeaders } from './texts.ts';

describe('CSV headers (FEAT-019 item 8)', () => {
  it('every language names every column of Dutch, non-empty', () => {
    const { nl } = EXPORT_LOCALES;
    for (const [locale, file] of Object.entries(EXPORT_LOCALES)) {
      for (const name of Object.keys(nl) as (keyof typeof nl)[]) {
        expect(Object.keys(file[name]).sort(), `${locale}.${name}`).toEqual(Object.keys(nl[name]).sort());
        for (const text of Object.values(file[name] as Record<string, string>)) expect(text.trim()).not.toBe('');
      }
    }
    expect(Object.keys(EXPORT_LOCALES).sort()).toEqual(['de', 'en', 'fr', 'nl']);
  });

  it('gives the headers in the staff language', () => {
    expect(exportHeaders('de', 'importReport', ['row', 'result'])).toEqual(['Zeile', 'Ergebnis']);
    expect(exportHeaders('nl', 'importReport', ['row', 'result'])).toEqual(['Rij', 'Resultaat']);
  });
});
