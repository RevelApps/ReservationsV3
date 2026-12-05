import type { NotificationLocale, NotificationTemplateKey } from '@guestit/contracts';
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
      out += `<a href="${href}" style="color:#1f5f4a">${href}</a>`;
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
 */
function withoutEmptyLines(text: string, values: MessageValues): string {
  const empty = OPTIONAL_LINES.filter((name) => !values[name]);
  if (empty.length === 0) return text;
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((line) => !empty.some((name) => line.includes(`{${name}}`)))
    .join('\n');
}

export function renderMessage(
  locale: NotificationLocale,
  given: MessageText,
  values: MessageValues & { restaurant: string },
): RenderedMessage {
  const template = { subject: given.subject, body: withoutEmptyLines(given.body, values) };
  const layout = LOCALES[locale].layout;
  const footer = fill(layout.footer, values);
  const subject = fill(template.subject, values).replace(/[\r\n]+/g, ' ');
  const paragraphs = template.body
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((paragraph) =>
      paragraph
        .split('\n')
        .map((line) => htmlLine(line, values))
        .join('<br>'),
    )
    .map((paragraph) => `<p style="margin:0 0 16px">${paragraph}</p>`)
    .join('');
  const html =
    `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><title>${escapeHtml(subject)}</title></head>` +
    '<body style="margin:0;padding:24px;background:#f4f2ee;font-family:Helvetica,Arial,sans-serif;color:#1d1d1b">' +
    '<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:8px;padding:28px 28px 12px">' +
    `<div style="font-size:18px;font-weight:bold;margin:0 0 20px">${escapeHtml(values.restaurant)}</div>` +
    `<div style="font-size:15px;line-height:1.5">${paragraphs}</div>` +
    '</div>' +
    `<p style="max-width:560px;margin:16px auto 0;font-size:12px;color:#6b6b66">${escapeHtml(footer)}</p>` +
    '</body></html>';
  return {
    subject,
    text: `${fill(template.body, values)}\n\n-- \n${footer}\n`,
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
