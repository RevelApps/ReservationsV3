import { smsSegments } from '@guestit/contracts';
import { describe, expect, it } from 'vitest';
import { messagingFromEnv, reportedProviders, smsTransportFor } from './messaging.ts';
import { renderSms } from './render.ts';
import { ledgerMonth } from './sms-usage.ts';

// Block B36 (DR-100): the provider switch, the built-in SMS texts and the
// month a provider report is booked in.

describe('messagingFromEnv (DR-100 a)', () => {
  it('unset: no provider, no SMS is sent', async () => {
    const setup = messagingFromEnv({});
    expect(setup).toEqual({ provider: null, webhookSecret: null });
    const transport = smsTransportFor(setup);
    expect(transport.available).toBe(false);
    await expect(transport.send({ to: '+31612345678', text: 'x' })).rejects.toThrow('not configured');
  });

  it('simulated: the simulated transport answers a message id; refused in production', async () => {
    const setup = messagingFromEnv({ MESSAGING_PROVIDER: 'simulated', MESSAGING_WEBHOOK_SECRET: 'x'.repeat(32) });
    expect(setup).toEqual({ provider: 'simulated', webhookSecret: 'x'.repeat(32) });
    const sent = await smsTransportFor(setup).send({ to: '+31612345678', text: 'x' });
    expect(sent.messageId).toMatch(/^sim-sms-[0-9a-f-]{36}$/);
    expect(() => messagingFromEnv({ MESSAGING_PROVIDER: 'simulated', NODE_ENV: 'production' })).toThrow('production');
  });

  it('cm (FEAT-026 P2): the CM.com transport with the product token and default sender; both required', () => {
    const setup = messagingFromEnv({
      MESSAGING_PROVIDER: 'cm',
      SMS_PROVIDER_API_KEY: ' token ',
      SMS_SENDER_ID: '+3197010000000',
      NODE_ENV: 'production',
    });
    expect(setup).toEqual({
      provider: 'cm',
      webhookSecret: null,
      cm: { productToken: 'token', sender: '+3197010000000' },
    });
    const transport = smsTransportFor(setup);
    expect(transport).toMatchObject({ available: true, provider: 'cm', replyCapable: true });
    expect(() => messagingFromEnv({ MESSAGING_PROVIDER: 'cm', SMS_SENDER_ID: 'Guestit' })).toThrow(
      'SMS_PROVIDER_API_KEY',
    );
    expect(() => messagingFromEnv({ MESSAGING_PROVIDER: 'cm', SMS_PROVIDER_API_KEY: 'token' })).toThrow(
      'SMS_SENDER_ID',
    );
  });

  it('an unknown provider is no provider; a short webhook secret is refused', () => {
    expect(messagingFromEnv({ MESSAGING_PROVIDER: 'twilio' }).provider).toBeNull();
    expect(() => messagingFromEnv({ MESSAGING_WEBHOOK_SECRET: 'short' })).toThrow('32');
  });

  it('the simulated provider reports on its SMS and on the e-mails of the SMTP transport', () => {
    expect(reportedProviders('simulated', 'sms')).toEqual(['simulated']);
    expect(reportedProviders('simulated', 'email')).toEqual(['simulated', 'smtp']);
  });
});

describe('renderSms', () => {
  const values = {
    restaurant: 'De Kade',
    name: 'Jan',
    date: 'dinsdag 29 september',
    time: '19:00',
    party: '4',
    minutes: '15',
    link: 'https://book.guestit.nl/manage/AAAAAAAAAAAAAAAAAAAAAA',
  };

  it('fills the built-in text and ends with the opt-out line, in Dutch and English', () => {
    expect(renderSms('nl', 'confirmation', values)).toBe(
      'De Kade: je reservering voor 4 personen op dinsdag 29 september om 19:00 staat genoteerd. Wijzigen of annuleren: https://book.guestit.nl/manage/AAAAAAAAAAAAAAAAAAAAAA\nGeen sms meer? Antwoord STOP.',
    );
    expect(renderSms('en', 'waitlist_offer', values)).toBe(
      'De Kade: a table is free for 4 guests at 19:00. Call within 15 minutes to take it.\nNo more texts? Reply STOP.',
    );
  });

  it('every built-in text fits two segments with a 40-character name', () => {
    const long = { ...values, restaurant: 'Restaurant De Gouden Leeuw van Panningen', date: 'woensdag 30 september' };
    for (const locale of ['nl', 'en'] as const) {
      for (const key of [
        'confirmation',
        'request_received',
        'request_confirmed',
        'reminder',
        'waitlist_offer',
        'time_proposal',
      ] as const) {
        expect(smsSegments(renderSms(locale, key, long)), `${locale} ${key}`).toBeLessThanOrEqual(2);
      }
    }
  });
});

describe('ledgerMonth (DR-100 c)', () => {
  const at = (iso: string) => new Date(iso);
  it('a report counts in the month it describes while that month is open', () => {
    expect(ledgerMonth(at('2026-09-30T23:59:00Z'), at('2026-10-04T12:00:00Z'))).toBe('2026-09');
    expect(ledgerMonth(at('2026-10-01T00:00:00Z'), at('2026-10-04T12:00:00Z'))).toBe('2026-10');
  });
  it('once the month is closed (the 5th), or for a report from the future, it counts in the current month', () => {
    expect(ledgerMonth(at('2026-09-30T23:59:00Z'), at('2026-10-05T00:00:00Z'))).toBe('2026-10');
    expect(ledgerMonth(at('2026-08-15T00:00:00Z'), at('2026-10-02T00:00:00Z'))).toBe('2026-10');
    expect(ledgerMonth(at('2026-11-01T00:00:00Z'), at('2026-10-31T23:00:00Z'))).toBe('2026-10');
  });
});
