import { z } from 'zod';
import { Locale } from '../common/locale.ts';
import {
  MarketingContentByLanguage,
  MarketingCta,
  MarketingResults,
  MarketingSms,
  type MarketingSms as MarketingSmsType,
} from './marketing.ts';

/**
 * Marketing automations (FEAT-026 P3; registers DR-165, DR-177). A location
 * switches on messages that go by themselves when something happens:
 *
 * - `win_back`: a guest whose last visit at the location was N days ago
 *   (default 120) and who has not booked again;
 * - `thank_you`: N days after a guest's first visit at the location
 *   (default 1, the next day), inside the send window.
 *
 * The message is composed like a campaign (the same fields, the fixed e-mail
 * layout, the placeholders; the SMS with its opt-out line). The same consent
 * rules, quiet hours, frequency cap (automations count towards it) and SMS
 * budget apply, and it is sent through the same pipeline. A guest gets one
 * message per automation per occurrence (win-back: per last visit;
 * thank-you: once). An automation reacts to what happens while it is on: it
 * does not message guests whose moment passed before it was switched on.
 *
 * Birthday (no birth date in the guest profile) and the gift card expiry
 * reminder (already sent by FEAT-025 as a service message) are not
 * automations here (DR-177).
 */

export const MarketingAutomationKind = z.enum(['win_back', 'thank_you']);
export type MarketingAutomationKind = z.infer<typeof MarketingAutomationKind>;

/** `email_or_sms`: e-mail to a guest who may be e-mailed, else SMS — one message per guest per occurrence. */
export const MarketingAutomationChannel = z.enum(['email', 'sms', 'email_or_sms']);
export type MarketingAutomationChannel = z.infer<typeof MarketingAutomationChannel>;

/** `awaiting_approval`: switched on by someone without marketing.send while the approval step is on. */
export const MarketingAutomationStatus = z.enum(['off', 'awaiting_approval', 'on']);
export type MarketingAutomationStatus = z.infer<typeof MarketingAutomationStatus>;

/** The condition's range and default per kind (days), and the default send window. */
export const MARKETING_AUTOMATION_DAYS: Record<MarketingAutomationKind, { min: number; max: number; default: number }> =
  {
    win_back: { min: 14, max: 730, default: 120 },
    thank_you: { min: 1, max: 14, default: 1 },
  };
export const MARKETING_AUTOMATION_WINDOW = { start: '10:00', end: '18:00' } as const;
/** How many local days back a missed evaluation still catches up (a worker that was down). */
export const MARKETING_AUTOMATION_CATCH_UP_DAYS = 2;

const ClockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const Instant = z.iso.datetime({ offset: true });

/** What the card shows of the last 30 days (sent through the automation, and reservations through its button). */
export const MarketingAutomationSummary = z.object({
  sent: z.int(),
  reservations: z.int(),
});
export type MarketingAutomationSummary = z.infer<typeof MarketingAutomationSummary>;

export const MarketingAutomation = z.object({
  kind: MarketingAutomationKind,
  status: MarketingAutomationStatus,
  channel: MarketingAutomationChannel,
  /** Win-back: no visit for this many days; thank-you: this many days after the first visit. */
  days: z.int(),
  /** The local send window of the location (HH:MM); a day's messages start inside it. */
  windowStart: ClockTime,
  windowEnd: ClockTime,
  defaultLanguage: Locale,
  /** The e-mail per language (channel email or email_or_sms). */
  content: MarketingContentByLanguage,
  /** The SMS (channel sms or email_or_sms; null otherwise). */
  sms: MarketingSms.nullable(),
  imageAssetId: z.uuid().nullable(),
  cta: MarketingCta,
  enabledAt: Instant.nullable(),
  submittedAt: Instant.nullable(),
  /** The local date it was last evaluated. */
  lastRunDate: z.iso.date().nullable(),
  /** 0 = never saved (the defaults are shown). */
  version: z.int(),
  updatedAt: Instant.nullable(),
  summary: MarketingAutomationSummary,
});
export type MarketingAutomation = z.infer<typeof MarketingAutomation>;

export const MarketingAutomationList = z.object({ items: z.array(MarketingAutomation) });
export type MarketingAutomationList = z.infer<typeof MarketingAutomationList>;

/** The e-mail needs its text in the default language; the SMS too; email_or_sms needs both. */
const hasDefaultText = (body: {
  channel: MarketingAutomationChannel;
  defaultLanguage: Locale;
  content: MarketingContentByLanguage;
  sms: MarketingSmsType | null;
}) =>
  (body.channel === 'sms' || body.content[body.defaultLanguage] !== undefined) &&
  (body.channel === 'email'
    ? body.sms === null
    : body.sms !== null && body.sms.content[body.defaultLanguage] !== undefined);

/**
 * Saves an automation while it is off (marketing.edit), version-checked (0 for
 * the first save). The kind's day range is checked by the server.
 */
export const UpdateMarketingAutomationRequest = z
  .strictObject({
    channel: MarketingAutomationChannel,
    days: z.int().min(1).max(730),
    windowStart: ClockTime,
    windowEnd: ClockTime,
    defaultLanguage: Locale,
    content: MarketingContentByLanguage,
    sms: MarketingSms.nullable(),
    imageAssetId: z.uuid().nullable(),
    cta: MarketingCta,
    version: z.int().min(0),
  })
  .refine(hasDefaultText, { path: ['content'], message: 'MARKETING_DEFAULT_LANGUAGE_MISSING' })
  .refine((body) => body.windowStart < body.windowEnd, {
    path: ['windowEnd'],
    message: 'MARKETING_AUTOMATION_WINDOW',
  })
  .refine((body) => body.channel !== 'sms' || body.imageAssetId === null, {
    path: ['imageAssetId'],
    message: 'MARKETING_SMS_NO_IMAGE',
  });
export type UpdateMarketingAutomationRequest = z.infer<typeof UpdateMarketingAutomationRequest>;

/** The results of an automation: every run together (tests excluded); the same shape as a campaign's. */
export const MarketingAutomationResults = MarketingResults;
export type MarketingAutomationResults = z.infer<typeof MarketingAutomationResults>;

/** The preview of an automation: one language, and for email_or_sms which of its two messages. */
export const MarketingAutomationPreviewQuery = z.strictObject({
  language: Locale.optional(),
  channel: z.enum(['email', 'sms']).optional(),
});
export type MarketingAutomationPreviewQuery = z.infer<typeof MarketingAutomationPreviewQuery>;
