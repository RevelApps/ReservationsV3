import { describe, expect, it } from 'vitest';
import {
  CreateMarketingCampaignRequest,
  MarketingAudienceFilters,
  MarketingCta,
  MarketingScheduleRequest,
  MarketingTestRequest,
  UpdateMarketingSettingsRequest,
  UpdateMarketingSmsSettingsRequest,
  UpdateMarketingTestNumberRequest,
} from './marketing.ts';

// FEAT-026 P1 (DR-165, DR-175): the request shapes refuse what the server
// would otherwise have to guess.

const text = {
  subject: 'Nieuw menu',
  previewText: null,
  heading: null,
  body: 'Kom proeven.',
  buttonLabel: 'Reserveer',
};
const campaign = {
  name: 'Lente',
  audienceId: null,
  defaultLanguage: 'nl' as const,
  content: { nl: text },
  imageAssetId: null,
  cta: { kind: 'booking' as const },
};
const settings = {
  replyTo: null,
  footerAddress: null,
  ownFromAddress: null,
  quietStart: '21:00',
  quietEnd: '09:00',
  frequencyCap: 4,
  frequencyDays: 30,
  attributionDays: 14,
  approvalRequired: false,
  softOptIn: false,
  version: 0,
};

describe('marketing contracts (FEAT-026)', () => {
  it('accepts an empty audience filter, and refuses a visit range that is upside down', () => {
    expect(MarketingAudienceFilters.safeParse({}).success).toBe(true);
    expect(MarketingAudienceFilters.safeParse({ minVisits: 2, maxVisits: 5 }).success).toBe(true);
    expect(MarketingAudienceFilters.safeParse({ minVisits: 5, maxVisits: 2 }).success).toBe(false);
  });

  it('has no consent filter: consent always applies', () => {
    expect(MarketingAudienceFilters.safeParse({ consent: 'any' }).success).toBe(false);
  });

  it('needs the text of the default language', () => {
    expect(CreateMarketingCampaignRequest.safeParse(campaign).success).toBe(true);
    expect(CreateMarketingCampaignRequest.safeParse({ ...campaign, defaultLanguage: 'en' }).success).toBe(false);
  });

  it('takes plain text only: no HTML field exists', () => {
    expect(
      CreateMarketingCampaignRequest.safeParse({ ...campaign, content: { nl: { ...text, html: '<b>x</b>' } } }).success,
    ).toBe(false);
  });

  it('attaches an offer, experience or gift card by id, or nothing', () => {
    expect(MarketingCta.safeParse({ kind: 'booking' }).success).toBe(true);
    expect(MarketingCta.safeParse({ kind: 'offer', id: '0f8fad5b-d9cb-469f-a165-70867728950e' }).success).toBe(true);
    expect(MarketingCta.safeParse({ kind: 'offer' }).success).toBe(false);
    expect(MarketingCta.safeParse({ kind: 'url', href: 'https://example.com' }).success).toBe(false);
  });

  it('schedules now, or at a local date and time with an optional occurrence', () => {
    expect(MarketingScheduleRequest.safeParse({ when: 'now', version: 1 }).success).toBe(true);
    expect(
      MarketingScheduleRequest.safeParse({ when: 'later', date: '2027-03-28', time: '02:30', version: 1 }).success,
    ).toBe(true);
    expect(
      MarketingScheduleRequest.safeParse({ when: 'later', date: '2027-03-28', time: '24:00', version: 1 }).success,
    ).toBe(false);
    expect(MarketingScheduleRequest.safeParse({ when: 'later', version: 1 }).success).toBe(false);
  });

  it('refuses quiet hours that start and end at the same time', () => {
    expect(UpdateMarketingSettingsRequest.safeParse(settings).success).toBe(true);
    expect(UpdateMarketingSettingsRequest.safeParse({ ...settings, quietEnd: '21:00' }).success).toBe(false);
  });

  it('does not let open tracking be switched on in P1', () => {
    expect(UpdateMarketingSettingsRequest.safeParse({ ...settings, openTracking: true }).success).toBe(false);
  });

  it('P2: an SMS campaign carries plain text per language and a sender name of 1-11 letters, digits or spaces', () => {
    const sms = {
      ...campaign,
      channel: 'sms' as const,
      content: {},
      sms: { sender: 'De Kade', content: { nl: { text: 'Hoi!' } } },
    };
    expect(CreateMarketingCampaignRequest.safeParse(sms).success).toBe(true);
    expect(CreateMarketingCampaignRequest.safeParse({ ...sms, sms: { ...sms.sms, sender: null } }).success).toBe(true);
    for (const sender of ['Restaurant De Kade', '12345', 'De-Kade', '']) {
      expect(CreateMarketingCampaignRequest.safeParse({ ...sms, sms: { ...sms.sms, sender } }).success, sender).toBe(
        false,
      );
    }
    // The default language's text is needed; an e-mail campaign has no SMS part and an SMS campaign needs one.
    expect(
      CreateMarketingCampaignRequest.safeParse({ ...sms, sms: { sender: null, content: { en: { text: 'Hi' } } } })
        .success,
    ).toBe(false);
    expect(CreateMarketingCampaignRequest.safeParse({ ...sms, sms: null }).success).toBe(false);
    expect(CreateMarketingCampaignRequest.safeParse({ ...campaign, sms: sms.sms }).success).toBe(false);
    expect(CreateMarketingCampaignRequest.parse(campaign)).toMatchObject({ channel: 'email', sms: null });
  });

  it('P2: a test never takes a number from the request; the own number is saved apart and must be a mobile one', () => {
    expect(MarketingTestRequest.safeParse({ language: 'nl', phone: '+31612345678' }).success).toBe(false);
    expect(UpdateMarketingTestNumberRequest.parse({ phone: '+31 6 1234 5678' })).toEqual({ phone: '+31612345678' });
    expect(UpdateMarketingTestNumberRequest.safeParse({ phone: '+31201234567' }).success).toBe(false);
    expect(UpdateMarketingTestNumberRequest.parse({ phone: null })).toEqual({ phone: null });
  });

  it('P2: the monthly SMS budget is 0 to € 10,000 in cents, version-checked', () => {
    expect(UpdateMarketingSmsSettingsRequest.safeParse({ budgetCents: 5000, version: 0 }).success).toBe(true);
    expect(UpdateMarketingSmsSettingsRequest.safeParse({ budgetCents: -1, version: 0 }).success).toBe(false);
    expect(UpdateMarketingSmsSettingsRequest.safeParse({ budgetCents: 1_000_001, version: 0 }).success).toBe(false);
    expect(UpdateMarketingSmsSettingsRequest.safeParse({ budgetCents: 5000 }).success).toBe(false);
  });
});
