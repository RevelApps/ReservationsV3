import { describe, expect, it } from 'vitest';
import {
  CreateMarketingCampaignRequest,
  MarketingAudienceFilters,
  MarketingCta,
  MarketingScheduleRequest,
  UpdateMarketingSettingsRequest,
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
});
