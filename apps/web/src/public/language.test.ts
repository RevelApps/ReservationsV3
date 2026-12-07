import { describe, expect, it } from 'vitest';
import { initialGuestLanguage } from './language';

// FEAT-019 item 2: lang parameter of the embed → this browser's earlier choice →
// browser language → location default.
describe('the first language of the guest pages', () => {
  it('takes the embed language first', () => {
    expect(initialGuestLanguage('?lang=fr', 'en', ['de-DE'])).toEqual({ locale: 'fr', source: 'link' });
    expect(initialGuestLanguage('?lang=DE-at', null, [])).toEqual({ locale: 'de', source: 'link' });
  });

  it('then the earlier choice in this browser, then the browser language', () => {
    expect(initialGuestLanguage('?lang=es', 'en', ['de-DE'])).toEqual({ locale: 'en', source: 'memory' });
    expect(initialGuestLanguage('', null, ['es-ES', 'fr-BE'])).toEqual({ locale: 'fr', source: 'browser' });
  });

  it('leaves it to the location when nothing names a supported language', () => {
    expect(initialGuestLanguage('', null, ['es-ES', 'it'])).toEqual({ locale: 'nl', source: 'location' });
  });
});
