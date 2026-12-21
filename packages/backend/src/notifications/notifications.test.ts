import { NotificationLocale, NotificationTemplateKey, unknownPlaceholders } from '@guestit/contracts';
import { describe, expect, it } from 'vitest';
import { reminderDue } from './intents.ts';
import { defaultTemplate, maskEmail, maskPhone, NOTIFICATION_LOCALES, renderMessage } from './render.ts';
import { experienceLine, longDate, sendErrorCode } from './sender.ts';
import { EmailDeliveryOffError } from '../email/transport.ts';

// Block B22b (DR-74): the built-in texts, the renderer, masking and the
// reminder rule. The texts' use in real sends is tested end to end in
// apps/api/test/notifications.

const placeholders = (text: string) => [...text.matchAll(/\{([a-z]+)\}/g)].map((m) => m[1]).sort();

describe('built-in texts (acceptance 7)', () => {
  it('every default message exists in every language, non-empty', () => {
    for (const key of NotificationTemplateKey.options) {
      for (const locale of NotificationLocale.options) {
        const text = defaultTemplate(locale, key);
        expect(text.subject.trim(), `${locale}.${key}.subject`).not.toBe('');
        expect(text.body.trim(), `${locale}.${key}.body`).not.toBe('');
      }
    }
    for (const locale of NotificationLocale.options) {
      expect(Object.keys(NOTIFICATION_LOCALES[locale].templates).sort(), locale).toEqual(
        [...NotificationTemplateKey.options].sort(),
      );
    }
    expect([...NotificationLocale.options].sort()).toEqual(['de', 'en', 'fr', 'nl']);
  });

  it('every language uses the placeholders of Dutch, and only the ones the message offers', () => {
    for (const key of NotificationTemplateKey.options) {
      const nl = defaultTemplate('nl', key);
      for (const locale of NotificationLocale.options) {
        const other = defaultTemplate(locale, key);
        expect(placeholders(other.subject + other.body), `${locale}.${key}`).toEqual(
          placeholders(nl.subject + nl.body),
        );
        const text = defaultTemplate(locale, key);
        expect(unknownPlaceholders(key, text.subject, 'subject'), `${locale}.${key}.subject`).toEqual([]);
        expect(unknownPlaceholders(key, text.body, 'body'), `${locale}.${key}.body`).toEqual([]);
      }
    }
  });

  it('the messages with a manage link carry it; the cancellation and the waitlist offer do not', () => {
    for (const key of ['confirmation', 'request_received', 'request_confirmed', 'reminder'] as const) {
      expect(defaultTemplate('nl', key).body).toContain('{link}');
    }
    expect(defaultTemplate('nl', 'cancellation').body).not.toContain('{link}');
    expect(defaultTemplate('nl', 'waitlist_offer').body).toContain('{minutes}');
  });

  it('the layout strings exist in every language', () => {
    for (const locale of NotificationLocale.options) {
      expect(NOTIFICATION_LOCALES[locale].layout.footer).toContain('{restaurant}');
      expect(NOTIFICATION_LOCALES[locale].layout.from).toContain('{restaurant}');
    }
  });
});

describe('placeholders a message does not offer', () => {
  it('are reported, including {link} in a subject and a misspelt Dutch name', () => {
    expect(unknownPlaceholders('confirmation', 'Hallo {naam}', 'body')).toEqual(['naam']);
    expect(unknownPlaceholders('confirmation', 'Link {link}', 'subject')).toEqual(['link']);
    expect(unknownPlaceholders('confirmation', 'Link {link}', 'body')).toEqual([]);
    expect(unknownPlaceholders('cancellation', '{link}', 'body')).toEqual(['link']);
    expect(unknownPlaceholders('waitlist_offer', '{minutes} {date}', 'body')).toEqual(['date']);
    expect(unknownPlaceholders('reminder', '{} {name}', 'body')).toEqual(['']);
  });
});

describe('rendering (DR-74 c)', () => {
  const values = {
    name: '<script>alert(1)</script> & "Jan"',
    party: '4',
    date: 'dinsdag 29 september',
    time: '19:00',
    restaurant: 'Tatsu <Haarlem>',
    link: 'https://reserve.test/manage/abc_DEF-123',
  };

  it('escapes every literal and every value in the HTML part; only the manage link becomes an anchor', () => {
    const out = renderMessage('nl', { subject: 'Hoi {name}', body: '<b>Vet</b> {name}\n\n{link}' }, values);
    expect(out.html).not.toContain('<script>');
    expect(out.html).not.toContain('<b>');
    expect(out.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;Jan&quot;');
    expect(out.html).toContain('&lt;b&gt;Vet&lt;/b&gt;');
    expect(out.html).toContain('Tatsu &lt;Haarlem&gt;');
    expect(out.html).toContain(
      '<a href="https://reserve.test/manage/abc_DEF-123" style="color:#1f5f4a">https://reserve.test/manage/abc_DEF-123</a>',
    );
    expect(out.html.match(/<a /g)).toHaveLength(1);
  });

  it('a link value that is not http(s) stays text', () => {
    const out = renderMessage('en', { subject: 's', body: '{link}' }, { ...values, link: 'javascript:alert(1)' });
    expect(out.html).not.toContain('<a ');
    expect(out.html).toContain('javascript:alert(1)');
  });

  it('keeps paragraphs and line breaks; the text part is the plain text with the footer', () => {
    const out = renderMessage('en', { subject: '{restaurant}', body: 'One\ntwo\n\nThree' }, values);
    expect(out.html).toContain('<p style="margin:0 0 16px">One<br>two</p><p style="margin:0 0 16px">Three</p>');
    expect(out.text).toBe(
      'One\ntwo\n\nThree\n\n-- \nYou receive this message because you were in contact with Tatsu <Haarlem>. Sent via Guestit.\n',
    );
    expect(out.subject).toBe('Tatsu <Haarlem>');
    expect(out.fromName).toBe('Tatsu Haarlem via Guestit');
  });

  it('a subject never carries a line break (no header injection)', () => {
    const out = renderMessage('nl', { subject: 'Hoi {name}', body: 'x' }, { ...values, name: 'Jan\r\nBcc: x@y.z' });
    expect(out.subject).toBe('Hoi Jan Bcc: x@y.z');
  });

  it('an unknown placeholder stays as written', () => {
    const out = renderMessage('nl', { subject: 's', body: 'Hallo {naam}' }, values);
    expect(out.text.startsWith('Hallo {naam}')).toBe(true);
  });

  it('the long date follows the location’s calendar and the language', () => {
    // 22:30Z on 28 September is already 29 September in Amsterdam.
    const instant = new Date('2026-09-28T22:30:00.000Z');
    expect(longDate(instant, 'Europe/Amsterdam', 'nl')).toBe('dinsdag 29 september');
    expect(longDate(instant, 'Europe/Amsterdam', 'en')).toBe('Tuesday 29 September');
  });
});

describe('the reservation type in a message (block B29; decision B13; DR-78 b)', () => {
  const values = {
    name: 'Sanne',
    party: '4',
    date: 'vrijdag 2 oktober',
    time: '19:00',
    restaurant: 'Noord',
    link: 'https://r.test/m/x',
  };

  it('the confirmation, request and reminder texts name the type in both languages', () => {
    const keys = ['confirmation', 'request_received', 'request_confirmed', 'reminder'] as const;
    for (const key of keys) {
      const nl = renderMessage('nl', defaultTemplate('nl', key), { ...values, type: 'High Wine' });
      const en = renderMessage('en', defaultTemplate('en', key), { ...values, type: 'High Wine' });
      expect(nl.text, key).toContain('Waarvoor: High Wine');
      expect(en.text, key).toContain('Booked for: High Wine');
      expect(en.html, key).toContain('Booked for: High Wine');
    }
    for (const key of ['cancellation', 'waitlist_offer'] as const) {
      expect(defaultTemplate('en', key).body, key).not.toContain('{type}');
    }
  });

  it('without a type the line is left out, never shown empty', () => {
    const out = renderMessage('en', defaultTemplate('en', 'confirmation'), { ...values, type: '' });
    expect(out.text).not.toContain('Booked for');
    expect(out.html).not.toContain('Booked for');
    expect(out.text).toContain('We have noted your reservation for 4 guests on vrijdag 2 oktober at 19:00.\n\nWant to');
    const own = renderMessage(
      'nl',
      { subject: 'Tot {date}', body: 'Hoi {name}\nType: {type}\nTot dan' },
      { ...values, type: '' },
    );
    expect(own.text.startsWith('Hoi Sanne\nTot dan')).toBe(true);
  });

  it('a template may use {type}; the name is escaped like every value', () => {
    expect(unknownPlaceholders('confirmation', 'Je komt voor {type}', 'body')).toEqual([]);
    expect(unknownPlaceholders('cancellation', 'Je kwam voor {type}', 'body')).toEqual(['type']);
    const out = renderMessage('nl', { subject: 's', body: 'Voor {type}' }, { ...values, type: '<i>Borrel</i>' });
    expect(out.html).toContain('&lt;i&gt;Borrel&lt;/i&gt;');
  });
});

describe('the Booking Experience in a message (block B32; FEAT-007 P4, P14)', () => {
  const values = {
    name: 'Sanne',
    party: '4',
    date: 'vrijdag 2 oktober',
    time: '17:30',
    restaurant: 'Noord',
    link: 'https://r.test/m/x',
    type: '',
  };

  it('the confirmation, request and reminder texts name the agreed reward in both languages', () => {
    for (const key of ['confirmation', 'request_received', 'request_confirmed', 'reminder'] as const) {
      const nl = renderMessage('nl', defaultTemplate('nl', key), { ...values, experience: '4× gratis drankje' });
      expect(nl.text, key).toContain('Booking Experience: 4× gratis drankje');
      expect(nl.html, key).toContain('Booking Experience: 4× gratis drankje');
    }
    expect(defaultTemplate('en', 'cancellation').body).not.toContain('{experience}');
  });

  it('without an experience the line is left out', () => {
    const out = renderMessage('nl', defaultTemplate('nl', 'confirmation'), { ...values, experience: '' });
    expect(out.text).not.toContain('Booking Experience');
  });

  it('the line counts the reward for the party, never below what was issued, with the conditions', () => {
    const agreement = {
      label: 'een gratis drankje',
      basis: 'per_person' as const,
      quantity: 1,
      conditions: null,
      used: 0,
    };
    expect(experienceLine(agreement, 4)).toBe('4× gratis drankje');
    expect(experienceLine({ ...agreement, used: 5 }, 4)).toBe('5× gratis drankje');
    expect(experienceLine({ ...agreement, basis: 'per_reservation', conditions: 'Vóór 18:00' }, 4)).toBe(
      '1× gratis drankje — Vóór 18:00',
    );
  });
});

describe('masking (DR-74 f)', () => {
  it('shows enough to recognise, never the address', () => {
    expect(maskEmail('jan.jansen@example.nl')).toBe('j***@e***.nl');
    expect(maskEmail('a@b')).toBe('a***@b***');
    expect(maskEmail('broken')).toBe('***');
    expect(maskPhone('+31612345678')).toBe('+31******678');
    expect(maskPhone('12345')).toBe('***');
  });
});

describe('the reminder rule (DR-74 e)', () => {
  const start = new Date('2026-09-29T17:00:00.000Z');
  it('24 hours before arrival for a booking made at least N days ahead', () => {
    expect(reminderDue(start, new Date('2026-09-24T10:00:00.000Z'), 2)).toEqual(new Date('2026-09-28T17:00:00.000Z'));
    expect(reminderDue(start, new Date('2026-09-27T17:00:00.000Z'), 2)).toEqual(new Date('2026-09-28T17:00:00.000Z'));
  });
  it('none for a booking made later than that, or when the moment has passed', () => {
    expect(reminderDue(start, new Date('2026-09-27T17:00:01.000Z'), 2)).toBeNull();
    expect(reminderDue(start, new Date('2026-09-24T10:00:00.000Z'), 7)).toBeNull();
    expect(reminderDue(start, new Date('2026-09-28T18:00:00.000Z'), 1)).toBeNull();
  });
});

describe('the reminder lead in hours (ZC item 4)', () => {
  const start = new Date('2026-09-29T17:00:00.000Z');
  it('4 hours before arrival when the location set 4, next to the N-days rule', () => {
    expect(reminderDue(start, new Date('2026-09-24T10:00:00.000Z'), 2, 4 * 3_600_000)).toEqual(
      new Date('2026-09-29T13:00:00.000Z'),
    );
    // Booked too late for the N-days rule: none, whatever the lead.
    expect(reminderDue(start, new Date('2026-09-28T17:00:00.000Z'), 2, 4 * 3_600_000)).toBeNull();
    // The moment has already passed when booked: none.
    expect(reminderDue(start, new Date('2026-09-29T14:00:00.000Z'), 0, 4 * 3_600_000)).toBeNull();
  });
  it('the default stays 24 hours', () => {
    expect(reminderDue(start, new Date('2026-09-24T10:00:00.000Z'), 2)).toEqual(new Date('2026-09-28T17:00:00.000Z'));
  });
});

describe('send errors in the log', () => {
  it('are a short class, never the provider’s text', () => {
    expect(sendErrorCode(new Error('550 mailbox unavailable for jan@example.nl'))).toBe('provider_rejected');
    expect(sendErrorCode(new Error('connect ECONNREFUSED'))).toBe('provider_unavailable');
    expect(sendErrorCode(new EmailDeliveryOffError())).toBe('provider_not_configured');
  });
});

// Codex (ZC item 6): the time proposal is accepted only through its link, so no text may lose it.
describe('the time proposal always carries its accept link (ZC item 6, Codex)', () => {
  const values = {
    name: 'Sanne',
    party: '4',
    date: 'vrijdag 2 oktober',
    time: '20:00',
    restaurant: 'Proef',
    link: 'https://reserve.test/manage/abc_DEF-123',
    type: '',
  };
  const anchor = `<a href="${values.link}"`;

  it('a {type} line that also holds {link} loses the type without a type, never the link', () => {
    const out = renderMessage(
      'en',
      { subject: 's', body: 'Hello {name}\nConfirm {type} here: {link}\nBye' },
      values,
      undefined,
      'time_proposal',
    );
    expect(out.text).toContain(values.link);
    expect(out.html).toContain(anchor);
    expect(out.text).not.toContain('Confirm');
  });

  it('a stored text without {link} still gets the link, in the text and the HTML part', () => {
    const out = renderMessage(
      'nl',
      { subject: 's', body: 'Beste {name},\n\nTot dan' },
      values,
      undefined,
      'time_proposal',
    );
    expect(out.text).toContain(values.link);
    expect(out.html).toContain(anchor);
  });

  it('the built-in proposal in every language keeps the link without a type', () => {
    for (const locale of NotificationLocale.options) {
      const out = renderMessage(locale, defaultTemplate(locale, 'time_proposal'), values, undefined, 'time_proposal');
      expect(out.text.split(values.link).length - 1, locale).toBe(1);
      expect(out.html, locale).toContain(anchor);
    }
  });
});
