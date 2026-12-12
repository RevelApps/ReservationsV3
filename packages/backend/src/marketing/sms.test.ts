import { isMobileNumber, smsCostCents, smsCount } from '@guestit/contracts';
import { describe, expect, it } from 'vitest';
import { campaignSmsSegments, renderCampaignSms, smsContentFor, smsOptOutLine, smsOptOutUrl } from './message.ts';
import {
  classifyRecipient,
  countAudience,
  DEFAULT_SMS_PRICE_MILLIS,
  type GuestFacts,
  smsBudgetAllows,
  smsBudgetMonthEnd,
  smsBudgetMonthStart,
  smsBudgetRemainingCents,
  smsPriceMillisFromEnv,
} from './rules.ts';

// FEAT-026 P2 (DR-166, DR-176): the pure rules of SMS campaigns — who may get
// one, the text with its opt-out line, the counter, the price and the budget.

const NOW = new Date('2027-05-12T10:00:00Z');
const guest = (overrides: Partial<GuestFacts> = {}): GuestFacts => ({
  visits: 3,
  lastVisitAt: new Date('2027-04-20T19:00:00Z'),
  language: 'nl',
  tags: [],
  email: 'anna@example.test',
  phone: '+31612345678',
  mergedIntoId: null,
  anonymisedAt: null,
  blocked: false,
  consent: { id: 'c-1', granted: true, source: 'widget' },
  smsConsent: null,
  ...overrides,
});

describe('who may get a campaign SMS', () => {
  it('marketing consent and a mobile number: yes, with the consent event as proof', () => {
    expect(classifyRecipient(guest(), false, NOW, 'sms')).toEqual({
      send: true,
      basis: 'consent',
      consentEventId: 'c-1',
    });
  });

  it('no number, a landline or a malformed number: no_address (counted, not sent)', () => {
    for (const phone of [null, '+31201234567', '0612345678', 'abc']) {
      expect(classifyRecipient(guest({ phone }), false, NOW, 'sms')).toEqual({ send: false, reason: 'no_address' });
    }
    // An e-mail campaign does not need the number.
    expect(classifyRecipient(guest({ phone: null }), false, NOW, 'email').send).toBe(true);
  });

  it('a withdrawn SMS consent (STOP, the SMS opt-out link) is an unsubscribe for SMS only', () => {
    const stopped = guest({ smsConsent: { granted: false } });
    expect(classifyRecipient(stopped, false, NOW, 'sms')).toEqual({ send: false, reason: 'unsubscribed' });
    expect(classifyRecipient(stopped, false, NOW, 'email').send).toBe(true);
  });

  it('soft opt-in never sends an SMS', () => {
    const noEvent = guest({ consent: null });
    expect(classifyRecipient(noEvent, true, NOW, 'email')).toMatchObject({ send: true, basis: 'soft_opt_in' });
    expect(classifyRecipient(noEvent, true, NOW, 'sms')).toEqual({ send: false, reason: 'no_consent' });
  });

  it('the audience count of an SMS campaign counts the guests without a mobile number apart', () => {
    const counts = countAudience(
      [guest(), guest({ id: 'g-2', phone: null } as Partial<GuestFacts>)],
      {},
      true,
      NOW,
      'sms',
    );
    expect(counts.reachable).toBe(1);
    expect(counts.leftOut.noAddress).toBe(1);
  });

  it('a mobile number: international form, a Dutch one +316…', () => {
    expect(isMobileNumber('+31612345678')).toBe(true);
    expect(isMobileNumber('+31 6 1234-5678')).toBe(true);
    expect(isMobileNumber('+32470123456')).toBe(true);
    expect(isMobileNumber('+31201234567')).toBe(false);
    expect(isMobileNumber('0612345678')).toBe(false);
  });
});

describe('the campaign SMS text', () => {
  const base = {
    locale: 'nl' as const,
    text: 'Hoi {firstname}, vrijdag live muziek bij {restaurant}!',
    restaurant: 'De Kade',
    guest: { firstName: 'Anna', name: 'Anna de Vries' },
    optOutUrl: 'https://book.guestit.nl/u/AAAAAAAAAAAAAAAAAAAAAA',
    test: false,
  };

  it('from the shared number: the restaurant first, the opt-out link with STOP last', () => {
    const rendered = renderCampaignSms({ ...base, sender: null, replyCapable: true });
    expect(rendered).toEqual({
      text:
        'De Kade: Hoi Anna, vrijdag live muziek bij De Kade!\n' +
        'Afmelden: https://book.guestit.nl/u/AAAAAAAAAAAAAAAAAAAAAA of antwoord STOP',
      stopReply: true,
    });
  });

  it('with a sender name: no prefix and no STOP (a name cannot receive replies); a test is marked', () => {
    const rendered = renderCampaignSms({ ...base, sender: 'DeKade', replyCapable: true, test: true });
    expect(rendered.stopReply).toBe(false);
    expect(rendered.text).toBe(
      '[TEST] Hoi Anna, vrijdag live muziek bij De Kade!\nAfmelden: https://book.guestit.nl/u/AAAAAAAAAAAAAAAAAAAAAA',
    );
  });

  it('the opt-out link is short, on the public site', () => {
    expect(smsOptOutUrl('https://book.guestit.nl/', 'tok')).toBe('https://book.guestit.nl/u/tok');
  });

  it('every opt-out line stays GSM-7, so it never turns a message into UCS-2', () => {
    for (const locale of ['nl', 'en', 'de', 'fr'] as const) {
      for (const stop of [true, false]) {
        const line = smsOptOutLine(locale, 'https://book.guestit.nl/u/AAAAAAAAAAAAAAAAAAAAAA', stop);
        expect(smsCount(line).encoding, `${locale} ${stop}`).toBe('gsm7');
      }
    }
  });

  it('counts the segments with the opt-out line and a link of real length', () => {
    const count = campaignSmsSegments(
      { ...base, text: 'a'.repeat(80), sender: null, test: false },
      { publicBaseUrl: 'https://book.guestit.nl', replyCapable: true },
    );
    // "De Kade: " (9) + 80 + "\n" + "Afmelden: " (10) + 48-character link + " of antwoord STOP" (17) = 165 → 2 segments.
    expect(count).toMatchObject({ encoding: 'gsm7', characters: 165, segments: 2 });
  });

  it('the guest’s language, else the default language', () => {
    const stored = { nl: { text: 'Hallo' }, en: { text: 'Hello' } };
    expect(smsContentFor(stored, 'en', 'nl')).toEqual({ language: 'en', text: 'Hello' });
    expect(smsContentFor(stored, 'fr', 'nl')).toEqual({ language: 'nl', text: 'Hallo' });
    expect(smsContentFor('nonsense', 'nl', 'nl')).toBeNull();
  });
});

describe('the counter (GSM-7 and UCS-2)', () => {
  it('GSM-7: 160 in one segment, 153 per segment beyond', () => {
    expect(smsCount('a'.repeat(160))).toEqual({ encoding: 'gsm7', characters: 160, segments: 1, perSegment: 160 });
    expect(smsCount('a'.repeat(161))).toEqual({ encoding: 'gsm7', characters: 161, segments: 2, perSegment: 153 });
    expect(smsCount('€'.repeat(10)).characters).toBe(20);
  });

  it('one character outside GSM-7 makes the whole text UCS-2: 70, then 67 per segment', () => {
    expect(smsCount('ê' + 'a'.repeat(69))).toMatchObject({ encoding: 'ucs2', segments: 1, perSegment: 70 });
    expect(smsCount('ê' + 'a'.repeat(70))).toMatchObject({ encoding: 'ucs2', segments: 2, perSegment: 67 });
    expect(smsCount('🙂').characters).toBe(2);
  });
});

describe('price and budget', () => {
  it('the default price is a placeholder of € 0.09 per segment; the environment may set another', () => {
    expect(DEFAULT_SMS_PRICE_MILLIS).toBe(90);
    expect(smsPriceMillisFromEnv({})).toBe(90);
    expect(smsPriceMillisFromEnv({ MARKETING_SMS_PRICE_MILLIS: '75' })).toBe(75);
    for (const bad of ['0', '-1', '0.09', '20000', 'abc']) {
      expect(() => smsPriceMillisFromEnv({ MARKETING_SMS_PRICE_MILLIS: bad }), bad).toThrow(
        'MARKETING_SMS_PRICE_MILLIS',
      );
    }
  });

  it('cost = segments × price, rounded up to whole cents', () => {
    expect(smsCostCents(1000, 90)).toBe(9000);
    expect(smsCostCents(1, 75)).toBe(8);
  });

  it('the budget allows a message only while the month stays within it', () => {
    // € 10 at € 0.09: 111 segments fit, 112 do not.
    expect(smsBudgetAllows(1000, 110, 1, 90)).toBe(true);
    expect(smsBudgetAllows(1000, 111, 1, 90)).toBe(false);
    expect(smsBudgetAllows(0, 0, 1, 90)).toBe(false);
    expect(smsBudgetRemainingCents(1000, 100, 90)).toBe(100);
    expect(smsBudgetRemainingCents(1000, 200, 90)).toBe(0);
  });

  it('the budget month is the UTC month of the usage ledger', () => {
    const late = new Date('2027-05-31T23:30:00Z');
    expect(smsBudgetMonthStart(late).toISOString()).toBe('2027-05-01T00:00:00.000Z');
    expect(smsBudgetMonthEnd(late).toISOString()).toBe('2027-06-01T00:00:00.000Z');
  });
});
