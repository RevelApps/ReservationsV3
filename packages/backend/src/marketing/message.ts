import {
  type Locale,
  MarketingContentByLanguage,
  type MarketingContent,
  MarketingCta,
  MarketingSmsContentByLanguage,
  type NotificationLocale,
  SMS_LINK_TOKEN_SAMPLE,
  smsCount,
} from '@guestit/contracts';
import {
  NOTIFICATION_LOCALES,
  renderMessage,
  type EmailLayout,
  type RenderedMessage,
} from '../notifications/render.ts';
import { marketingValues } from './rules.ts';

/**
 * A campaign e-mail (FEAT-026 § 5), rendered by the one renderer into the
 * fixed layout of FEAT-022: the location's published look and logo, the
 * heading, one image, the text, one button and the marketing footer with the
 * unsubscribe link. Everything the restaurant typed is plain text and is
 * escaped; the placeholders are `{firstname}`, `{restaurant}`, `{location}`.
 * Used by the sender and by the composer's preview, so both show the same.
 */

/** The text of one language, or the campaign's default language when the guest's is missing. */
export function contentFor(
  stored: unknown,
  language: Locale,
  fallback: Locale,
): { language: Locale; content: MarketingContent } | null {
  const parsed = MarketingContentByLanguage.safeParse(stored);
  if (!parsed.success) return null;
  const own = parsed.data[language];
  if (own) return { language, content: own };
  const other = parsed.data[fallback];
  return other ? { language: fallback, content: other } : null;
}

export function parseCta(stored: unknown): MarketingCta {
  const parsed = MarketingCta.safeParse(stored);
  return parsed.success ? parsed.data : { kind: 'booking' };
}

/**
 * Where the button leads: the booking page (or, for a gift card, the shop)
 * with `?ref=campaign&cid=<campaign>`, so the booking is attributed (§ 8).
 */
export function campaignTarget(publicBaseUrl: string, slug: string, campaignId: string, cta: MarketingCta): string {
  const base = publicBaseUrl.replace(/\/+$/, '');
  const page = cta.kind === 'gift_card' ? 'shop' : 'book';
  return `${base}/${page}/${encodeURIComponent(slug)}?ref=campaign&cid=${campaignId}`;
}

/** The campaign's image for guests: one address per campaign, so mail providers' image proxies can cache it. */
export function campaignImageUrl(publicBaseUrl: string, campaignId: string): string {
  return `${publicBaseUrl.replace(/\/+$/, '')}/api/public/marketing/campaigns/${campaignId}/image`;
}

export interface CampaignRender {
  locale: Locale;
  content: MarketingContent;
  restaurant: string;
  guest: { firstName: string | null; name: string | null };
  layout: EmailLayout;
  imageUrl: string | null;
  buttonUrl: string;
  unsubscribeUrl: string;
  footerAddress: string | null;
  test: boolean;
}

// ── SMS (P2; DR-166, DR-176) ────────────────────────────────────────────────

/** The SMS text of one language, or the default language's when the guest's is missing. */
export function smsContentFor(
  stored: unknown,
  language: Locale,
  fallback: Locale,
): { language: Locale; text: string } | null {
  const parsed = MarketingSmsContentByLanguage.safeParse(stored);
  if (!parsed.success) return null;
  const own = parsed.data[language];
  if (own) return { language, text: own.text };
  const other = parsed.data[fallback];
  return other ? { language: fallback, text: other.text } : null;
}

/** The opt-out link of an SMS: short, on the public site, the same confirm page as e-mail (`/u/<token>`). */
export function smsOptOutUrl(publicBaseUrl: string, token: string): string {
  return `${publicBaseUrl.replace(/\/+$/, '')}/u/${token}`;
}

/** The opt-out line added to every campaign SMS; with STOP only when sent from the reply-capable number. */
export function smsOptOutLine(locale: Locale, url: string, stopReply: boolean): string {
  const strings = NOTIFICATION_LOCALES[locale as NotificationLocale].marketing;
  return (stopReply ? strings.smsOptOutStop : strings.smsOptOut).replace('{link}', url);
}

export interface CampaignSmsRender {
  locale: Locale;
  text: string;
  restaurant: string;
  guest: { firstName: string | null; name: string | null };
  optOutUrl: string;
  /** The campaign's alphanumeric sender, or null for the shared number. */
  sender: string | null;
  /** The provider's default sender can receive replies (STOP works when no sender name is set). */
  replyCapable: boolean;
  test: boolean;
}

/**
 * A campaign SMS (FEAT-026 § 5): the restaurant's plain text with the
 * placeholders filled in, the opt-out line at the end (always, counted in the
 * segments; acceptance 3). Sent from the shared number, the text starts with
 * the restaurant's name, so the guest knows who sends it (§ 3.3); an
 * alphanumeric sender already says so. A test starts with "[TEST]".
 */
export function renderCampaignSms(input: CampaignSmsRender): { text: string; stopReply: boolean } {
  const values = marketingValues(input.guest, input.restaurant);
  const body = input.text
    .replace(/\{([a-z]+)\}/g, (match, name: string) => (values as Record<string, string>)[name] ?? match)
    .trim();
  const stopReply = input.sender === null && input.replyCapable;
  const named = input.sender === null ? `${input.restaurant}: ${body}` : body;
  const text = `${input.test ? '[TEST] ' : ''}${named}\n${smsOptOutLine(input.locale, input.optOutUrl, stopReply)}`;
  return { text, stopReply };
}

/** What the batch and the API need to count a campaign SMS before it is sent (P2; DR-176). */
export interface SmsCountContext {
  publicBaseUrl: string;
  /** The SMS provider's default sender can receive replies (the STOP line is added). */
  replyCapable: boolean;
}

/**
 * The segments of one campaign SMS as the guest would get it — the text with
 * the placeholders filled in, the restaurant's name, and the opt-out line with
 * a link of real length (a sample token). The sender counts again at send;
 * the provider's own count wins there.
 */
export function campaignSmsSegments(
  input: Omit<CampaignSmsRender, 'optOutUrl' | 'replyCapable'>,
  context: SmsCountContext,
): ReturnType<typeof smsCount> {
  const rendered = renderCampaignSms({
    ...input,
    optOutUrl: smsOptOutUrl(context.publicBaseUrl, SMS_LINK_TOKEN_SAMPLE),
    replyCapable: context.replyCapable,
  });
  return smsCount(rendered.text);
}

export function renderCampaign(input: CampaignRender): RenderedMessage {
  const locale = input.locale as NotificationLocale;
  const strings = NOTIFICATION_LOCALES[locale].marketing;
  const values = marketingValues(input.guest, input.restaurant);
  const fill = (text: string) =>
    text.replace(/\{([a-z]+)\}/g, (match, name: string) => (values as Record<string, string>)[name] ?? match);
  const footer = [fill(strings.footer), input.footerAddress].filter(Boolean).join(' ');
  return renderMessage(locale, { subject: input.content.subject, body: input.content.body }, values, {
    ...input.layout,
    heading: input.content.heading ? fill(input.content.heading) : null,
    intro: null,
    promotion: null,
    actions: null,
    rate: null,
    voucher: null,
    marketing: {
      previewText: input.content.previewText ? fill(input.content.previewText) : null,
      imageUrl: input.imageUrl,
      button: { label: fill(input.content.buttonLabel), url: input.buttonUrl },
      unsubscribe: { label: strings.unsubscribe, url: input.unsubscribeUrl },
      footer,
      banner: input.test ? strings.test : null,
    },
  });
}
