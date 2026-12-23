import { type NotificationLocale, type NotificationTemplateKey, REQUIRED_BODY_PLACEHOLDERS } from '@guestit/contracts';
import de from './locales/de.json';
import en from './locales/en.json';
import fr from './locales/fr.json';
import nl from './locales/nl.json';

/**
 * Guest messages (block B22b; DR-74 c): the built-in texts in the four languages (FEAT-019)
 * and the renderer. A text is plain text with `{placeholder}`s; the renderer
 * makes a text part and an HTML part in a fixed layout. Every literal piece
 * and every value is HTML-escaped, so neither a staff text nor a guest's name
 * can inject markup; only the manage link becomes an anchor, and only when it
 * is an http(s) URL.
 */

const LOCALES = { nl, en, de, fr } as const;

export interface MessageText {
  subject: string;
  body: string;
}

/** The built-in text of one message in one language. */
export function defaultTemplate(locale: NotificationLocale, key: NotificationTemplateKey): MessageText {
  return LOCALES[locale].templates[key];
}

/** Every built-in text and the layout strings, every language (checked by a test). */
export const NOTIFICATION_LOCALES = LOCALES;

export type MessageValues = Partial<Record<string, string>>;

export interface RenderedMessage {
  subject: string;
  text: string;
  html: string;
  fromName: string;
}

const PLACEHOLDER = /\{([a-z]+)\}/g;

function fill(text: string, values: MessageValues): string {
  return text.replace(PLACEHOLDER, (match, name: string) => values[name] ?? match);
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** One line of the template as HTML: literals and values escaped, the manage link as an anchor. */
function htmlLine(line: string, values: MessageValues): string {
  let out = '';
  let last = 0;
  for (const match of line.matchAll(PLACEHOLDER)) {
    out += escapeHtml(line.slice(last, match.index));
    const name = match[1]!;
    const value = values[name];
    if (value === undefined) out += escapeHtml(match[0]);
    else if (name === 'link' && /^https?:\/\//.test(value)) {
      const href = escapeHtml(value);
      out += `<a href="${href}" style="color:${values.__accent ?? STANDARD.accent}">${href}</a>`;
    } else out += escapeHtml(value);
    last = match.index + match[0].length;
  }
  return out + escapeHtml(line.slice(last));
}

/** The placeholders whose line is left out when they are empty. */
const OPTIONAL_LINES = ['type', 'experience'] as const;

/**
 * Block B29 (DR-78 b): a line that holds `{type}` is left out when the
 * reservation has no type, so "Booked for:" never stands there empty. Block
 * B32 (FEAT-007 P14): the same for `{experience}` without an agreement.
 * ZC item 6 (Codex): such a line never takes the manage link with it; the
 * link stays on a line of its own.
 */
function withoutEmptyLines(text: string, values: MessageValues): string {
  const empty = OPTIONAL_LINES.filter((name) => !values[name]);
  if (empty.length === 0) return text;
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .flatMap((line) => {
      if (!empty.some((name) => line.includes(`{${name}}`))) return [line];
      return line.includes('{link}') ? ['{link}'] : [];
    })
    .join('\n');
}

/**
 * ZC item 6 (Codex): a message that is acted on only through a placeholder
 * (the time proposal's `{link}`) always carries it, also when a stored text
 * lacks it: then it is added as a paragraph of its own.
 */
function withRequired(body: string, values: MessageValues, key: NotificationTemplateKey | undefined): string {
  const missing = (key ? (REQUIRED_BODY_PLACEHOLDERS[key] ?? []) : []).filter(
    (name) => values[name] && !body.includes(`{${name}}`),
  );
  if (missing.length === 0) return body;
  return `${body.trimEnd()}\n\n${missing.map((name) => `{${name}}`).join('\n')}`;
}

/**
 * FEAT-022 (DR-159): what the published widget design adds to a guest
 * e-mail. `look` is null before the first Publish (the standard look); the
 * buttons come from the message kind, never from a text, so no setting can
 * remove them.
 */
export interface EmailLayout {
  look: {
    page: string;
    card: string;
    text: string;
    heading: string;
    accent: string;
    button: string;
    buttonInk: string;
    font: string;
    corners: number;
  } | null;
  logo: { url: string; height: number; background: string | null; bar: boolean; centred: boolean } | null;
  /** The confirmation's heading (own text or the standard one); null for no heading. */
  heading: string | null;
  /** FEAT-024 (DR-161 ao): the confirmation's own opening line under the heading; absent or null for none. */
  intro?: string | null;
  promotion: { title: string; text: string; button: string; url: string; photoUrl: string | null } | null;
  /** The two self-service buttons (one manage token, two sections of the manage page). */
  actions: { change: string; cancel: string } | null;
  /** FEAT-024 P10 (DR-161 af): the review request's "Rate your visit" button (the guest's review page). */
  rate?: string | null;
  /**
   * FEAT-025 (DR-168): the voucher card of a gift card e-mail — title, value
   * or package, details, the code, its QR image and the button to the public
   * voucher page. Every text is escaped; the image and the button only with
   * an http(s) address.
   */
  voucher?: {
    title: string;
    headline: string;
    lines: string[];
    codeLabel: string;
    code: string;
    qrUrl: string;
    button: { label: string; url: string };
    /** Voucher design (DR-171 e): the product's image on top of the card (http(s) only), or none. */
    imageUrl?: string | null;
    /** Voucher design: the product's colour (#RRGGBB only) for the card's border and title; else the look's accent. */
    accent?: string | null;
  } | null;
  /**
   * FEAT-026 (DR-165): a campaign e-mail — the hidden preview text, one
   * image, one button and, instead of the standard footer, the marketing
   * footer with the unsubscribe link. Every text is escaped; the image, the
   * button and the link only with an http(s) address.
   */
  marketing?: {
    previewText: string | null;
    imageUrl: string | null;
    button: { label: string; url: string };
    unsubscribe: { label: string; url: string };
    footer: string;
    /** A test send says so at the top. */
    banner: string | null;
  } | null;
}

/** Cancel is always red with white text (FEAT-022 behaviour 4); 5.9:1. */
const CANCEL = { background: '#B42318', ink: '#FFFFFF' };
const STANDARD = {
  page: '#f4f2ee',
  card: '#ffffff',
  text: '#1d1d1b',
  heading: '#1d1d1b',
  accent: '#1f5f4a',
  button: '#1f5f4a',
  buttonInk: '#FFFFFF',
  font: 'Helvetica,Arial,sans-serif',
  corners: 8,
};
const safeUrl = (url: string) => /^https?:\/\//.test(url);

/** White or dark text, whichever reads better on this background. */
function inkOn(background: string): string {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(background.slice(at, at + 2), 16)) as [number, number, number];
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#1D1D1B' : '#FFFFFF';
}

function button(href: string, label: string, background: string, ink: string, corners: number): string {
  return (
    `<a href="${escapeHtml(href)}" style="display:inline-block;margin:0 8px 8px 0;padding:12px 20px;` +
    `background:${background};color:${ink};border-radius:${Math.min(corners, 24)}px;font-weight:bold;` +
    `text-decoration:none">${escapeHtml(label)}</a>`
  );
}

export function renderMessage(
  locale: NotificationLocale,
  given: MessageText,
  values: MessageValues & { restaurant: string },
  extra?: EmailLayout,
  /** The message, for the placeholders it must carry (ZC item 6: the proposal's link). */
  key?: NotificationTemplateKey,
): RenderedMessage {
  const template = { subject: given.subject, body: withRequired(withoutEmptyLines(given.body, values), values, key) };
  const look = extra?.look ?? STANDARD;
  const shown = { ...values, __accent: look.accent };
  const layout = LOCALES[locale].layout;
  const footer = fill(layout.footer, values);
  const subject = fill(template.subject, values).replace(/[\r\n]+/g, ' ');
  const paragraphs = template.body
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((paragraph) =>
      paragraph
        .split('\n')
        .map((line) => htmlLine(line, shown))
        .join('<br>'),
    )
    .map((paragraph) => `<p style="margin:0 0 16px">${paragraph}</p>`)
    .join('');
  const corners = Math.min(look.corners, 24);
  const logo = extra?.logo && safeUrl(extra.logo.url) ? extra.logo : null;
  const align = logo?.centred ? 'center' : 'left';
  // The alt text shows until the guest loads images, so it must be readable on the logo's background.
  const altInk = logo?.background ? inkOn(logo.background) : look.heading;
  const image = logo
    ? `<img src="${escapeHtml(logo.url)}" alt="${escapeHtml(values.restaurant)}" height="${logo.height}" ` +
      `style="height:${logo.height}px;width:auto;max-width:100%;border:0;display:inline-block;` +
      `font-size:18px;font-weight:bold;color:${altInk}">`
    : '';
  // The bar is a row of its own above the padded text: web mail drops negative margins, which broke the bar.
  const bar =
    logo?.bar === true
      ? `<div style="text-align:${align};padding:20px 28px;border-radius:${corners}px ${corners}px 0 0;` +
        `${logo.background ? `background:${logo.background};` : ''}">${image}</div>`
      : '';
  const header = bar
    ? ''
    : logo
      ? `<div style="text-align:${align};margin:0 0 20px;${logo.background ? `background:${logo.background};` : ''}">${image}</div>`
      : `<div style="font-size:18px;font-weight:bold;margin:0 0 20px;color:${look.heading}">${escapeHtml(values.restaurant)}</div>`;
  const heading = extra?.heading
    ? `<h1 style="font-size:22px;line-height:1.3;margin:0 0 16px;color:${look.heading}">${escapeHtml(extra.heading)}</h1>`
    : '';
  const intro = extra?.intro
    ? `<p style="margin:0 0 16px;font-size:15px;line-height:1.5">${escapeHtml(extra.intro)}</p>`
    : '';
  const strings = LOCALES[locale].layout;
  const actions =
    extra?.actions && safeUrl(extra.actions.change) && safeUrl(extra.actions.cancel)
      ? `<div style="margin:8px 0 20px">` +
        button(extra.actions.change, strings.change, look.button, look.buttonInk, corners) +
        button(extra.actions.cancel, strings.cancel, CANCEL.background, CANCEL.ink, corners) +
        '</div>'
      : '';
  const rate =
    extra?.rate && safeUrl(extra.rate)
      ? `<div style="margin:8px 0 20px">${button(extra.rate, strings.rate, look.button, look.buttonInk, corners)}</div>`
      : '';
  const card = extra?.voucher ?? null;
  // A colour enters a style attribute only in the strict #RRGGBB form.
  const cardAccent = card?.accent && /^#[0-9A-Fa-f]{6}$/.test(card.accent) ? card.accent : look.accent;
  const voucher = card
    ? `<div style="margin:4px 0 20px;border:2px solid ${cardAccent};border-radius:${corners}px;padding:20px">` +
      (card.imageUrl && safeUrl(card.imageUrl)
        ? `<img src="${escapeHtml(card.imageUrl)}" alt="" width="476" style="display:block;width:100%;height:auto;` +
          `border:0;border-radius:${Math.max(corners - 4, 0)}px;margin:0 0 16px">`
        : '') +
      `<div style="font-size:13px;text-transform:uppercase;letter-spacing:1px;color:${cardAccent};margin:0 0 6px">${escapeHtml(card.title)}</div>` +
      `<div style="font-size:24px;font-weight:bold;line-height:1.25;margin:0 0 10px;color:${look.heading}">${escapeHtml(card.headline)}</div>` +
      card.lines.map((line) => `<div style="margin:0 0 4px">${escapeHtml(line)}</div>`).join('') +
      `<div style="margin:16px 0 4px;font-size:13px">${escapeHtml(card.codeLabel)}</div>` +
      `<div style="font-family:'Courier New',Courier,monospace;font-size:22px;font-weight:bold;letter-spacing:2px;margin:0 0 16px">${escapeHtml(card.code)}</div>` +
      (safeUrl(card.qrUrl)
        ? `<img src="${escapeHtml(card.qrUrl)}" alt="QR" width="160" height="160" style="display:block;width:160px;height:160px;border:0;margin:0 0 16px">`
        : '') +
      (safeUrl(card.button.url)
        ? button(card.button.url, card.button.label, look.button, look.buttonInk, corners)
        : '') +
      '</div>'
    : '';
  const promo = extra?.promotion && safeUrl(extra.promotion.url) ? extra.promotion : null;
  const promotion = promo
    ? `<div style="margin:4px 0 20px;border:1px solid ${look.accent};border-radius:${corners}px;overflow:hidden">` +
      (promo.photoUrl && safeUrl(promo.photoUrl)
        ? `<img src="${escapeHtml(promo.photoUrl)}" alt="" width="504" style="display:block;width:100%;height:auto;border:0">`
        : '') +
      `<div style="padding:16px">` +
      `<div style="font-size:17px;font-weight:bold;margin:0 0 6px;color:${look.heading}">${escapeHtml(promo.title)}</div>` +
      (promo.text ? `<p style="margin:0 0 12px">${escapeHtml(promo.text)}</p>` : '') +
      button(promo.url, promo.button, look.accent, '#FFFFFF', corners) +
      '</div></div>'
    : '';
  const campaign = extra?.marketing ?? null;
  const preheader = campaign?.previewText
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(campaign.previewText)}</div>`
    : '';
  const banner = campaign?.banner
    ? `<div style="margin:0 0 16px;padding:8px 12px;border-radius:${corners}px;background:#FEF3C7;color:#78350F;font-size:13px">${escapeHtml(campaign.banner)}</div>`
    : '';
  const campaignImage =
    campaign?.imageUrl && safeUrl(campaign.imageUrl)
      ? `<img src="${escapeHtml(campaign.imageUrl)}" alt="" width="504" style="display:block;width:100%;height:auto;` +
        `border:0;border-radius:${Math.max(corners - 4, 0)}px;margin:0 0 20px">`
      : '';
  const campaignButton =
    campaign && safeUrl(campaign.button.url)
      ? `<div style="margin:8px 0 20px">${button(campaign.button.url, campaign.button.label, look.button, look.buttonInk, corners)}</div>`
      : '';
  const footerHtml =
    campaign && safeUrl(campaign.unsubscribe.url)
      ? `${escapeHtml(campaign.footer)} <a href="${escapeHtml(campaign.unsubscribe.url)}" style="color:#6b6b66">${escapeHtml(campaign.unsubscribe.label)}</a>`
      : escapeHtml(footer);
  const html =
    `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><title>${escapeHtml(subject)}</title></head>` +
    `<body style="margin:0;padding:24px;background:${look.page};font-family:${look.font};color:${look.text}">` +
    preheader +
    `<div style="max-width:560px;margin:0 auto;background:${look.card};border-radius:${corners}px">` +
    bar +
    `<div style="padding:28px 28px 12px">` +
    banner +
    header +
    heading +
    campaignImage +
    intro +
    `<div style="font-size:15px;line-height:1.5">${paragraphs}</div>` +
    voucher +
    actions +
    rate +
    campaignButton +
    promotion +
    '</div></div>' +
    `<p style="max-width:560px;margin:16px auto 0;font-size:12px;color:#6b6b66">${footerHtml}</p>` +
    '</body></html>';
  const textActions = extra?.actions
    ? `\n\n${strings.change}: ${extra.actions.change}\n${strings.cancel}: ${extra.actions.cancel}`
    : '';
  const textRate = extra?.rate ? `\n\n${strings.rate}: ${extra.rate}` : '';
  const textVoucher = card
    ? `\n\n${card.title}: ${card.headline}\n${card.lines.join('\n')}\n${card.codeLabel}: ${card.code}\n${card.button.label}: ${card.button.url}`
    : '';
  const textPromotion = promo ? `\n\n${promo.title}${promo.text ? `\n${promo.text}` : ''}\n${promo.url}` : '';
  const textButton = campaign ? `\n\n${campaign.button.label}: ${campaign.button.url}` : '';
  const textFooter = campaign
    ? `${campaign.footer}\n${campaign.unsubscribe.label}: ${campaign.unsubscribe.url}`
    : footer;
  const textBanner = campaign?.banner ? `${campaign.banner}\n\n` : '';
  return {
    subject,
    text: `${textBanner}${extra?.heading ? `${extra.heading}\n\n` : ''}${extra?.intro ? `${extra.intro}\n\n` : ''}${fill(template.body, values)}${textVoucher}${textActions}${textRate}${textButton}${textPromotion}\n\n-- \n${textFooter}\n`,
    html,
    fromName: fill(layout.from, values).replace(/["\r\n<>]/g, ''),
  };
}

/**
 * The messages that have an SMS (block B36): a cancellation goes by e-mail only
 * (DR-74 d), and so does the review request (FEAT-019; DR-148).
 */
export type SmsTemplateKey = Exclude<NotificationTemplateKey, 'cancellation' | 'review_request'>;

export function hasSms(key: NotificationTemplateKey): key is SmsTemplateKey {
  return key !== 'cancellation' && key !== 'review_request';
}

/**
 * An SMS (block B36; DR-100): the built-in short text of the message, filled,
 * with the opt-out line (DR-100 b). SMS texts are fixed in V1 — the e-mail
 * texts HQ or a location wrote are too long for a text message. No HTML.
 */
export function renderSms(locale: NotificationLocale, key: SmsTemplateKey, values: MessageValues): string {
  const texts = LOCALES[locale].sms;
  return `${fill(texts[key], values).replace(/\s+/g, ' ').trim()}\n${texts.optOut}`;
}

/** FEAT-017 (DR-155): a staff reply as a text message — staff's own words with the opt-out line. */
export function renderReplySms(locale: NotificationLocale, body: string): string {
  return `${body.trim()}\n${LOCALES[locale].sms.optOut}`;
}

/** `jan.jansen@example.nl` → `j***@e***.nl`: enough to recognise, not to read (DR-74 f). */
export function maskEmail(address: string): string {
  const at = address.lastIndexOf('@');
  if (at < 1) return '***';
  const domain = address.slice(at + 1);
  const dot = domain.lastIndexOf('.');
  const tld = dot > 0 ? domain.slice(dot) : '';
  return `${address[0]}***@${domain[0] ?? ''}***${tld}`;
}

/** `+31612345678` → `+31******678`. */
export function maskPhone(phone: string): string {
  const digits = phone.replace(/\s+/g, '');
  if (digits.length <= 6) return '***';
  return `${digits.slice(0, 3)}${'*'.repeat(digits.length - 6)}${digits.slice(-3)}`;
}
