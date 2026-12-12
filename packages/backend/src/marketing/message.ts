import {
  type Locale,
  MarketingContentByLanguage,
  type MarketingContent,
  MarketingCta,
  type NotificationLocale,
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
