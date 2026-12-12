import { z } from 'zod';
import { Locale, SUPPORTED_LOCALES } from '../common/locale.ts';

/**
 * Marketing campaigns (FEAT-026 P1; registers DR-165, DR-166, DR-175). A
 * location sends one e-mail to a filtered part of its guests. Only guests
 * whose latest marketing consent is "yes" are reachable (soft opt-in, off by
 * default, may add guests with a recent visit and no answer at all); everyone
 * else is counted as left out, with the reason. The text is plain text: the
 * server renders it into the fixed e-mail layout (FEAT-022) and escapes every
 * value, so no HTML from users reaches a guest.
 */

export const MARKETING_LIMITS = {
  audiencesPerLocation: 100,
  tags: 20,
  tagLength: 40,
  subject: 150,
  previewText: 150,
  heading: 120,
  body: 5000,
  buttonLabel: 40,
  name: 120,
  pageSize: 50,
  /** O4 (DR-165): the frequency cap's highest values. */
  maxFrequencyCap: 30,
  maxFrequencyDays: 90,
  maxAttributionDays: 60,
} as const;

/** The default sender (DR-175): Guestit's own address, no-reply; MARKETING_FROM_ADDRESS overrides it. */
export const DEFAULT_MARKETING_FROM_ADDRESS = 'book@guestit.nl';

const Tag = z.string().trim().min(1).max(MARKETING_LIMITS.tagLength);
const Days = z.int().min(1).max(3650);

/**
 * Who gets the campaign, among the guests known at the location. Every field
 * is optional; an empty filter is every guest. Consent is never a filter: it
 * always applies (FEAT-026 § 3).
 */
export const MarketingAudienceFilters = z
  .strictObject({
    minVisits: z.int().min(0).max(10_000).optional(),
    maxVisits: z.int().min(0).max(10_000).optional(),
    /** Came within the last N days. */
    lastVisitWithinDays: Days.optional(),
    /** Did not come for at least N days (a guest who never came counts as "not for a long time"). */
    noVisitForDays: Days.optional(),
    languages: z.array(Locale).max(SUPPORTED_LOCALES.length).optional(),
    /** Any of these tags (the guest's or the location's). */
    tags: z.array(Tag).max(MARKETING_LIMITS.tags).optional(),
  })
  .refine((f) => f.minVisits === undefined || f.maxVisits === undefined || f.minVisits <= f.maxVisits, {
    path: ['maxVisits'],
    message: 'MARKETING_VISITS_RANGE',
  });
export type MarketingAudienceFilters = z.infer<typeof MarketingAudienceFilters>;

export const MarketingAudience = z.object({
  id: z.uuid(),
  name: z.string(),
  filters: MarketingAudienceFilters,
  version: z.int(),
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
});
export type MarketingAudience = z.infer<typeof MarketingAudience>;

export const MarketingAudienceList = z.object({ items: z.array(MarketingAudience) });
export type MarketingAudienceList = z.infer<typeof MarketingAudienceList>;

const AudienceName = z.string().trim().min(1).max(80);

export const CreateMarketingAudienceRequest = z.strictObject({ name: AudienceName, filters: MarketingAudienceFilters });
export type CreateMarketingAudienceRequest = z.infer<typeof CreateMarketingAudienceRequest>;

export const UpdateMarketingAudienceRequest = z.strictObject({
  name: AudienceName,
  filters: MarketingAudienceFilters,
  version: z.int().min(1),
});
export type UpdateMarketingAudienceRequest = z.infer<typeof UpdateMarketingAudienceRequest>;

export const ArchiveMarketingAudienceRequest = z.strictObject({ version: z.int().min(1) });
export type ArchiveMarketingAudienceRequest = z.infer<typeof ArchiveMarketingAudienceRequest>;

/** The live count of a filter (POST /marketing/audiences/preview); changes nothing. */
export const MarketingAudiencePreviewRequest = z.strictObject({ filters: MarketingAudienceFilters });
export type MarketingAudiencePreviewRequest = z.infer<typeof MarketingAudiencePreviewRequest>;

/** Why a guest who matches the filter does not get the e-mail (FEAT-026 § 3). */
export const MarketingLeftOutReason = z.enum([
  'no_consent',
  'unsubscribed',
  'no_address',
  'merged',
  'anonymised',
  'blocked',
  'frequency_cap',
  'cancelled',
]);
export type MarketingLeftOutReason = z.infer<typeof MarketingLeftOutReason>;

export const MarketingLeftOut = z.object({
  noConsent: z.int(),
  unsubscribed: z.int(),
  noAddress: z.int(),
  mergedOrAnonymised: z.int(),
  blocked: z.int(),
});
export type MarketingLeftOut = z.infer<typeof MarketingLeftOut>;

export const MarketingAudiencePreview = z.object({
  /** Guests who match the filter. */
  matched: z.int(),
  /** Of those, the ones who may be mailed: consent (and soft opt-in while it is on). Never more. */
  reachable: z.int(),
  /** Of `reachable`, the guests mailed on soft opt-in (0 while it is off). */
  softOptIn: z.int(),
  leftOut: MarketingLeftOut,
});
export type MarketingAudiencePreview = z.infer<typeof MarketingAudiencePreview>;

// ── Campaigns ────────────────────────────────────────────────────────────────

/** One language of the e-mail: plain text; `{firstname}`, `{restaurant}` and `{location}` are filled in. */
export const MarketingContent = z.strictObject({
  subject: z.string().trim().min(1).max(MARKETING_LIMITS.subject),
  previewText: z.string().trim().max(MARKETING_LIMITS.previewText).nullable(),
  heading: z.string().trim().max(MARKETING_LIMITS.heading).nullable(),
  body: z.string().trim().min(1).max(MARKETING_LIMITS.body),
  buttonLabel: z.string().trim().min(1).max(MARKETING_LIMITS.buttonLabel),
});
export type MarketingContent = z.infer<typeof MarketingContent>;

export const MarketingContentByLanguage = z.strictObject({
  nl: MarketingContent.optional(),
  en: MarketingContent.optional(),
  de: MarketingContent.optional(),
  fr: MarketingContent.optional(),
});
export type MarketingContentByLanguage = z.infer<typeof MarketingContentByLanguage>;

/** The placeholders a text may use; any other `{name}` is shown as typed. */
export const MARKETING_PLACEHOLDERS = ['firstname', 'restaurant', 'location'] as const;

/**
 * Where the button leads (FEAT-026 § 5): always the booking page with
 * `?ref=campaign`; optionally with an offer, a Booking Experience or the gift
 * card shop attached. The attachment is read only: the campaign never changes it.
 */
export const MarketingCta = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('booking') }),
  z.strictObject({ kind: z.literal('offer'), id: z.uuid() }),
  z.strictObject({ kind: z.literal('experience'), id: z.uuid() }),
  z.strictObject({ kind: z.literal('gift_card'), id: z.uuid() }),
]);
export type MarketingCta = z.infer<typeof MarketingCta>;

export const MarketingCampaignStatus = z.enum([
  'draft',
  'awaiting_approval',
  'scheduled',
  'sending',
  'sent',
  'cancelled',
]);
export type MarketingCampaignStatus = z.infer<typeof MarketingCampaignStatus>;

const Instant = z.iso.datetime({ offset: true });

export const MarketingCampaign = z.object({
  id: z.uuid(),
  name: z.string(),
  status: MarketingCampaignStatus,
  channel: z.literal('email'),
  audienceId: z.uuid().nullable(),
  defaultLanguage: Locale,
  content: MarketingContentByLanguage,
  imageAssetId: z.uuid().nullable(),
  cta: MarketingCta,
  scheduledAt: Instant.nullable(),
  startedAt: Instant.nullable(),
  finishedAt: Instant.nullable(),
  submittedAt: Instant.nullable(),
  approvedAt: Instant.nullable(),
  cancelledAt: Instant.nullable(),
  version: z.int(),
  createdAt: Instant,
  updatedAt: Instant,
});
export type MarketingCampaign = z.infer<typeof MarketingCampaign>;

export const MarketingCampaignSummary = z.object({
  id: z.uuid(),
  name: z.string(),
  status: MarketingCampaignStatus,
  audienceName: z.string().nullable(),
  subject: z.string().nullable(),
  scheduledAt: Instant.nullable(),
  finishedAt: Instant.nullable(),
  /** Guests in the snapshot that got (or will get) the e-mail; null before sending. */
  recipients: z.int().nullable(),
  updatedAt: Instant,
});
export type MarketingCampaignSummary = z.infer<typeof MarketingCampaignSummary>;

export const MarketingCampaignList = z.object({ items: z.array(MarketingCampaignSummary) });
export type MarketingCampaignList = z.infer<typeof MarketingCampaignList>;

const campaignFields = {
  name: z.string().trim().min(1).max(MARKETING_LIMITS.name),
  /** null = every guest of the location who may be mailed. */
  audienceId: z.uuid().nullable(),
  defaultLanguage: Locale,
  content: MarketingContentByLanguage,
  imageAssetId: z.uuid().nullable(),
  cta: MarketingCta,
};

const hasDefaultText = (body: { defaultLanguage: Locale; content: MarketingContentByLanguage }) =>
  body.content[body.defaultLanguage] !== undefined;
const defaultTextIssue = { path: ['content'], message: 'MARKETING_DEFAULT_LANGUAGE_MISSING' };

export const CreateMarketingCampaignRequest = z.strictObject(campaignFields).refine(hasDefaultText, defaultTextIssue);
export type CreateMarketingCampaignRequest = z.infer<typeof CreateMarketingCampaignRequest>;

export const UpdateMarketingCampaignRequest = z
  .strictObject({ ...campaignFields, version: z.int().min(1) })
  .refine(hasDefaultText, defaultTextIssue);
export type UpdateMarketingCampaignRequest = z.infer<typeof UpdateMarketingCampaignRequest>;

/** A test of one language to the signed-in staff member's own address, through the one sender. */
export const MarketingTestRequest = z.strictObject({ language: Locale });
export type MarketingTestRequest = z.infer<typeof MarketingTestRequest>;

export const MarketingTestQueued = z.object({
  notificationId: z.uuid(),
  /** The staff member's address, masked. */
  toMasked: z.string(),
  language: Locale,
});
export type MarketingTestQueued = z.infer<typeof MarketingTestQueued>;

/**
 * Send now, or later at a local date and time of the location (ADR 0016): a
 * time that does not exist is refused, a time that occurs twice needs the
 * occurrence. With the approval step on, a user without `marketing.send`
 * submits it for approval instead.
 */
export const MarketingScheduleRequest = z.discriminatedUnion('when', [
  z.strictObject({ when: z.literal('now'), version: z.int().min(1) }),
  z.strictObject({
    when: z.literal('later'),
    date: z.iso.date(),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    occurrence: z.enum(['first', 'second']).optional(),
    version: z.int().min(1),
  }),
]);
export type MarketingScheduleRequest = z.infer<typeof MarketingScheduleRequest>;

export const MarketingVersionRequest = z.strictObject({ version: z.int().min(1) });
export type MarketingVersionRequest = z.infer<typeof MarketingVersionRequest>;

/** The rendered e-mail of one language, as a guest would get it (GET /preview?language=). */
export const MarketingPreviewQuery = z.strictObject({ language: Locale.optional() });
export type MarketingPreviewQuery = z.infer<typeof MarketingPreviewQuery>;

export const MarketingSenderWarning = z.enum(['no_reply', 'replies_to', 'none']);
export type MarketingSenderWarning = z.infer<typeof MarketingSenderWarning>;

export const MarketingSender = z.object({
  /** `default`: Guestit's address; `own`: the organisation's verified address. */
  mode: z.enum(['default', 'own']),
  fromName: z.string(),
  fromAddress: z.string(),
  replyTo: z.string().nullable(),
  /** DR-175: `no_reply` — replies are lost; `replies_to` — replies go to replyTo; `none` — own address. */
  warning: MarketingSenderWarning,
});
export type MarketingSender = z.infer<typeof MarketingSender>;

export const MarketingPreview = z.object({
  language: Locale,
  subject: z.string(),
  previewText: z.string().nullable(),
  html: z.string(),
  text: z.string(),
  sender: MarketingSender,
});
export type MarketingPreview = z.infer<typeof MarketingPreview>;

export const MarketingResults = z.object({
  /** Guests in the snapshot (test sends are not counted). */
  recipients: z.int(),
  sent: z.int(),
  delivered: z.int(),
  bounced: z.int(),
  failed: z.int(),
  skipped: z.int(),
  unsubscribed: z.int(),
  clicked: z.int(),
  /** Reservations made through the campaign's link within the attribution window. */
  reservations: z.int(),
  /** Different guests among those reservations. */
  guests: z.int(),
  attributionDays: z.int(),
  /** Opens are counted only while open tracking is on (O3: off); null = not tracked. */
  opened: z.int().nullable(),
  leftOut: z.record(MarketingLeftOutReason, z.int()),
});
export type MarketingResults = z.infer<typeof MarketingResults>;

// ── Sender settings (DR-175) ────────────────────────────────────────────────

export const MarketingDomainStatus = z.enum(['none', 'pending', 'verified', 'failed']);
export type MarketingDomainStatus = z.infer<typeof MarketingDomainStatus>;

/** A DNS record the restaurant adds at its domain host; the values come from the e-mail adapter. */
export const MarketingDnsRecord = z.object({
  purpose: z.enum(['spf', 'dkim', 'return_path', 'dmarc']),
  type: z.enum(['TXT', 'CNAME']),
  host: z.string(),
  value: z.string(),
  /** DMARC is advice: the address is verified without it. */
  required: z.boolean(),
});
export type MarketingDnsRecord = z.infer<typeof MarketingDnsRecord>;

export const MarketingSettings = z.object({
  sender: MarketingSender,
  /** Guestit's default address (MARKETING_FROM_ADDRESS). */
  defaultFromAddress: z.string(),
  ownAddress: z
    .object({
      address: z.string(),
      domain: z.string(),
      status: MarketingDomainStatus,
      checkedAt: Instant.nullable(),
      verifiedAt: Instant.nullable(),
      records: z.array(MarketingDnsRecord),
    })
    .nullable(),
  /** Whether the e-mail adapter can verify a domain (a provider is configured); false: Verify answers 503. */
  verificationAvailable: z.boolean(),
  replyTo: z.string().nullable(),
  footerAddress: z.string().nullable(),
  quietStart: z.string(),
  quietEnd: z.string(),
  frequencyCap: z.int(),
  frequencyDays: z.int(),
  ratePerMinute: z.int(),
  attributionDays: z.int(),
  approvalRequired: z.boolean(),
  softOptIn: z.boolean(),
  openTracking: z.boolean(),
  /** 0 = never saved (the defaults). */
  version: z.int(),
});
export type MarketingSettings = z.infer<typeof MarketingSettings>;

const HourMinute = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const UpdateMarketingSettingsRequest = z
  .strictObject({
    replyTo: z.email().max(254).nullable(),
    footerAddress: z.string().trim().min(1).max(200).nullable(),
    /** An own address at the organisation's domain; null = Guestit's default. A new address starts unverified. */
    ownFromAddress: z.email().max(254).nullable(),
    quietStart: HourMinute,
    quietEnd: HourMinute,
    frequencyCap: z.int().min(1).max(MARKETING_LIMITS.maxFrequencyCap),
    frequencyDays: z.int().min(1).max(MARKETING_LIMITS.maxFrequencyDays),
    attributionDays: z.int().min(1).max(MARKETING_LIMITS.maxAttributionDays),
    approvalRequired: z.boolean(),
    softOptIn: z.boolean(),
    version: z.int().min(0),
  })
  .refine((body) => body.quietStart !== body.quietEnd, { path: ['quietEnd'], message: 'MARKETING_QUIET_EMPTY' });
export type UpdateMarketingSettingsRequest = z.infer<typeof UpdateMarketingSettingsRequest>;

// ── Public unsubscribe (RFC 8058) ───────────────────────────────────────────

/**
 * The unsubscribe page (DR-175 i, changed 2026-12-12): GET only shows it — the
 * restaurant and the masked address — and never changes anything, because
 * link scanners in mail filters open links by themselves; the guest's button
 * (and a mail client's one-click POST, RFC 8058) unsubscribes.
 */
export const PublicUnsubscribe = z.object({
  restaurant: z.string(),
  /** The address the message went to, masked (`j***@e***.nl`); null for a test to staff or an erased guest. */
  addressMasked: z.string().nullable(),
  language: Locale,
  /** The guest's current state for this organisation's marketing e-mail. */
  state: z.enum(['subscribed', 'unsubscribed']),
});
export type PublicUnsubscribe = z.infer<typeof PublicUnsubscribe>;
