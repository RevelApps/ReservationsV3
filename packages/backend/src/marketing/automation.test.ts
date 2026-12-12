import { MARKETING_AUTOMATION_DAYS, UpdateMarketingAutomationRequest } from '@guestit/contracts';
import { describe, expect, it } from 'vitest';
import type { MarketingGuest } from './audience.ts';
import { automationChannelFor, automationDueRange, inSendWindow, THANK_YOU_OCCURRENCE } from './automation.ts';

// FEAT-026 P3 (DR-177): the pure rules of automations — the dates an
// automation reacts to, its local send window and the channel per guest.

const NOW = new Date('2027-05-12T10:00:00Z');
const guest = (overrides: Partial<MarketingGuest> = {}): MarketingGuest => ({
  id: 'g-1',
  firstName: 'Anna',
  name: 'Anna de Vries',
  visits: 1,
  lastVisitAt: new Date('2027-05-11T19:00:00Z'),
  language: 'nl',
  tags: [],
  email: 'anna@example.test',
  phone: '+31612345678',
  mergedIntoId: null,
  anonymisedAt: null,
  blocked: false,
  consent: { id: 'c-1', granted: true, source: 'booking' },
  smsConsent: null,
  ...overrides,
});

describe('the dates an automation reacts to', () => {
  it('switched on long ago: today and the two days before (a missed run catches up)', () => {
    expect(automationDueRange('2027-05-12', '2027-01-01')).toEqual({ from: '2027-05-10', to: '2027-05-12' });
  });

  it('switched on today: only today — never the backlog of before it was on', () => {
    expect(automationDueRange('2027-05-12', '2027-05-12')).toEqual({ from: '2027-05-12', to: '2027-05-12' });
  });

  it('switched on yesterday: yesterday and today', () => {
    expect(automationDueRange('2027-05-12', '2027-05-11')).toEqual({ from: '2027-05-11', to: '2027-05-12' });
  });

  it('crosses a month and a year end on local dates', () => {
    expect(automationDueRange('2027-01-01', '2026-01-01')).toEqual({ from: '2026-12-30', to: '2027-01-01' });
  });
});

describe('the send window (local time of the location)', () => {
  it('includes the start and excludes the end', () => {
    expect(inSendWindow('10:00', '10:00', '18:00')).toBe(true);
    expect(inSendWindow('17:59', '10:00', '18:00')).toBe(true);
    expect(inSendWindow('18:00', '10:00', '18:00')).toBe(false);
    expect(inSendWindow('09:59', '10:00', '18:00')).toBe(false);
  });

  it('reads the database time format (HH:MM:SS)', () => {
    expect(inSendWindow('12:30', '10:00:00', '18:00:00')).toBe(true);
  });
});

describe('the channel per guest', () => {
  it('e-mail: the campaign consent decision, with the consent event as proof', () => {
    expect(automationChannelFor('email', guest(), false, NOW, true)).toEqual({
      channel: 'email',
      decision: { send: true, basis: 'consent', consentEventId: 'c-1' },
    });
  });

  it('no marketing consent: nobody is messaged on any channel', () => {
    const none = guest({ consent: null });
    expect(automationChannelFor('email', none, false, NOW, true)).toBeNull();
    expect(automationChannelFor('sms', none, false, NOW, true)).toBeNull();
    expect(automationChannelFor('email_or_sms', none, false, NOW, true)).toBeNull();
  });

  it('withdrawn consent, merged, anonymised and blocked guests are never messaged', () => {
    for (const facts of [
      { consent: { id: 'c-2', granted: false, source: 'unsubscribe' } },
      { mergedIntoId: 'g-2' },
      { anonymisedAt: NOW },
      { blocked: true },
    ]) {
      expect(automationChannelFor('email_or_sms', guest(facts), false, NOW, true)).toBeNull();
    }
  });

  it('email_or_sms: e-mail first, SMS only for a guest who cannot be e-mailed — one message, never both', () => {
    expect(automationChannelFor('email_or_sms', guest(), false, NOW, true)?.channel).toBe('email');
    expect(automationChannelFor('email_or_sms', guest({ email: null }), false, NOW, true)?.channel).toBe('sms');
  });

  it('SMS needs SMS consent not withdrawn and a mobile number; soft opt-in never applies to SMS', () => {
    expect(automationChannelFor('sms', guest({ smsConsent: { granted: false } }), false, NOW, true)).toBeNull();
    expect(automationChannelFor('sms', guest({ phone: '+31201234567' }), false, NOW, true)).toBeNull();
    const softOnly = guest({ consent: null });
    expect(automationChannelFor('email', softOnly, true, NOW, true)?.decision.basis).toBe('soft_opt_in');
    expect(automationChannelFor('sms', softOnly, true, NOW, true)).toBeNull();
  });

  it('without an SMS provider SMS is never chosen (email_or_sms keeps e-mail only)', () => {
    expect(automationChannelFor('sms', guest(), false, NOW, false)).toBeNull();
    expect(automationChannelFor('email_or_sms', guest({ email: null }), false, NOW, false)).toBeNull();
  });

  it('thank-you has one fixed occurrence per guest', () => {
    expect(THANK_YOU_OCCURRENCE).toBe('first');
  });
});

describe('the automation contract', () => {
  const body = {
    channel: 'email' as const,
    days: 120,
    windowStart: '10:00',
    windowEnd: '18:00',
    defaultLanguage: 'nl' as const,
    content: {
      nl: {
        subject: 'We missen je',
        previewText: null,
        heading: null,
        body: 'Kom weer eens.',
        buttonLabel: 'Reserveer',
      },
    },
    sms: null,
    imageAssetId: null,
    cta: { kind: 'booking' as const },
    version: 0,
  };

  it('defaults: win-back 120 days, thank-you the next day', () => {
    expect(MARKETING_AUTOMATION_DAYS.win_back.default).toBe(120);
    expect(MARKETING_AUTOMATION_DAYS.thank_you.default).toBe(1);
  });

  it('accepts an e-mail automation with its default language', () => {
    expect(UpdateMarketingAutomationRequest.safeParse(body).success).toBe(true);
  });

  it('refuses a window that ends before it starts', () => {
    expect(
      UpdateMarketingAutomationRequest.safeParse({ ...body, windowStart: '18:00', windowEnd: '10:00' }).success,
    ).toBe(false);
  });

  it('email_or_sms needs both the e-mail and the SMS text in the default language', () => {
    expect(UpdateMarketingAutomationRequest.safeParse({ ...body, channel: 'email_or_sms' }).success).toBe(false);
    expect(
      UpdateMarketingAutomationRequest.safeParse({
        ...body,
        channel: 'email_or_sms',
        sms: { sender: null, content: { nl: { text: 'We missen je!' } } },
      }).success,
    ).toBe(true);
  });

  it('an SMS automation has no image and needs no e-mail text', () => {
    const sms = {
      ...body,
      channel: 'sms' as const,
      content: {},
      sms: { sender: null, content: { nl: { text: 'Hoi' } } },
    };
    expect(UpdateMarketingAutomationRequest.safeParse(sms).success).toBe(true);
    expect(
      UpdateMarketingAutomationRequest.safeParse({ ...sms, imageAssetId: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b' })
        .success,
    ).toBe(false);
  });
});
