import { escapeHtml } from '../notifications/render.ts';
import { emailText, type EmailLocale, type EmailTemplate } from './texts.ts';

/**
 * The guestit. one layout of the e-mails to staff (sign-in code, invitation, password, trial; owner 2026-12-24).
 * The text part stays the locale file's body; the HTML part is made from the same body, so the two never differ:
 * `{code}` becomes a panel, `{facts}` a small table and `{link}`, `{signin}` and `{forgot}` a button. Every literal and
 * every value is escaped. Tables and inline styles, because Outlook knows little else; the logo is a PNG, because mail
 * programs do not show SVG. Guest e-mails keep the restaurant's own look (`notifications/render.ts`).
 */

/** House style guestit. one 1.4.14 (`apps/web/vendor/guestit-one/tokens.json`). */
const STYLE = {
  graphite: '#0E1118',
  linen: '#F6F3ED',
  card: '#FFFFFF',
  action: '#295FE3',
  muted: '#5B606B',
  line: '#E4DFD5',
  barLine: '#4A5366',
  barText: '#D3D7DF',
  font: "Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif",
};

/** The last paragraph of every text; the HTML part has the logo and the footer instead. */
export const EMAIL_SIGNATURE = 'guestit. one Book';
export const EMAIL_FROM_NAME = 'guestit. one';
/** In `apps/web/public`: the official white wordmark (`guestit-one-white.svg`) as a PNG of 510 px wide. */
export const EMAIL_LOGO_PATH = '/mail/guestit-one-white.png';

const TABLE = 'role="presentation" cellpadding="0" cellspacing="0" border="0"';
/** The placeholders that become a button, with the text key of its label. */
const BUTTONS: Record<string, string> = { link: 'action', signin: 'action', forgot: 'action_forgot' };

export interface StaffEmail {
  subject: string;
  text: string;
  html: string;
  fromName: string;
}

export interface StaffEmailOptions {
  /** APP_BASE_URL without a slash at the end; the logo is served there. */
  baseUrl: string;
  /** The rows of `{facts}`: label and value. */
  facts?: [label: string, value: string][];
  /** The key of the body when a template has more than one. */
  body?: 'body' | 'body_step_up';
}

const paragraph = (text: string, quiet: boolean) =>
  `<p style="margin:0 0 16px;font-size:${quiet ? '14px;line-height:22px' : '16px;line-height:25px'};` +
  `color:${quiet ? STYLE.muted : STYLE.graphite}">${escapeHtml(text).replaceAll('\n', '<br>')}</p>`;

const codePanel = (code: string) =>
  `<table ${TABLE} width="100%" style="margin:8px 0 24px"><tr><td align="center" bgcolor="${STYLE.linen}" ` +
  `style="background:${STYLE.linen};border-radius:12px;padding:26px 12px"><div style="font-size:42px;line-height:48px;` +
  `font-weight:700;letter-spacing:8px;padding-left:8px;color:${STYLE.graphite}">${escapeHtml(code)}</div></td></tr></table>`;

const factTable = (facts: [string, string][]) => {
  const cell = `padding:13px 0;border-bottom:1px solid ${STYLE.line};font-size:15px;line-height:22px`;
  return (
    `<table ${TABLE} width="100%" style="margin:8px 0 24px;border-top:1px solid ${STYLE.line}">` +
    facts
      .map(
        ([label, value]) =>
          `<tr><td width="40%" style="${cell};color:${STYLE.muted}">${escapeHtml(label)}</td>` +
          `<td style="${cell};font-weight:700;color:${STYLE.graphite}">${escapeHtml(value)}</td></tr>`,
      )
      .join('') +
    '</table>'
  );
};

const button = (href: string, label: string) =>
  `<table ${TABLE} style="margin:8px 0 24px"><tr><td bgcolor="${STYLE.action}" style="background:${STYLE.action};` +
  `border-radius:10px"><a href="${escapeHtml(href)}" style="display:inline-block;padding:15px 28px;font-size:16px;` +
  `line-height:20px;font-weight:700;color:#FFFFFF;text-decoration:none">${escapeHtml(label)}</a></td></tr></table>`;

export function renderStaffEmail(
  locale: EmailLocale,
  template: EmailTemplate,
  given: Record<string, string>,
  { baseUrl, facts = [], body = 'body' }: StaffEmailOptions,
): StaffEmail {
  const values: Record<string, string> = {
    ...given,
    facts: facts.map(([label, value]) => `${label}: ${value}`).join('\n'),
  };
  // Placeholders stay in place while the body is split, so a value can never become a panel or a button.
  const parts = emailText(locale, template, body, null).split('\n\n');
  const lastBlock = parts.findLastIndex((part) => /^\{(code|facts|link|signin|forgot)\}$/.test(part));
  const content = parts
    .filter((part) => part !== EMAIL_SIGNATURE)
    .map((part, index) => {
      const name = /^\{([a-z]+)\}$/.exec(part)?.[1];
      if (name === 'code') return codePanel(values.code ?? '');
      if (name === 'facts') return factTable(facts);
      const label = name ? BUTTONS[name] : undefined;
      const href = name ? (given[name] ?? '') : '';
      if (label && /^https?:\/\//.test(href)) return button(href, emailText(locale, template, label, values));
      return paragraph(fillEmail(part, values), index > lastBlock);
    })
    .join('');
  const subject = emailText(locale, template, 'subject', values).replace(/[\r\n]+/g, ' ');
  const heading = emailText(locale, template, body === 'body' ? 'heading' : 'heading_step_up', values);
  const html =
    `<!doctype html><html lang="${locale}"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only">` +
    `<title>${escapeHtml(subject)}</title><style>@media(max-width:480px){.g-out{padding:0 0 24px!important}` +
    `.g-card{border-radius:0!important}.g-bar{padding:24px!important}.g-body{padding:32px 24px 16px!important}}</style></head>` +
    `<body style="margin:0;padding:0;background:${STYLE.linen};font-family:${STYLE.font}">` +
    `<table ${TABLE} width="100%" bgcolor="${STYLE.linen}" style="font-family:${STYLE.font}"><tr>` +
    `<td class="g-out" align="center" style="padding:32px 16px">` +
    `<table class="g-card" ${TABLE} width="100%" style="max-width:560px;border-radius:16px;overflow:hidden;background:${STYLE.card}">` +
    `<tr><td class="g-bar" align="left" bgcolor="${STYLE.graphite}" style="background:${STYLE.graphite};padding:28px 40px">` +
    `<table ${TABLE}><tr><td valign="middle"><img src="${escapeHtml(baseUrl + EMAIL_LOGO_PATH)}" alt="guestit. one" width="150" ` +
    `style="display:block;border:0;width:150px;height:auto;color:#FFFFFF;font-size:20px;font-weight:700"></td>` +
    `<td valign="middle" style="padding-left:14px"><div style="border-left:1px solid ${STYLE.barLine};padding-left:14px;` +
    `font-size:18px;line-height:24px;color:${STYLE.barText}">Book</div></td></tr></table></td></tr>` +
    `<tr><td class="g-body" align="left" style="padding:40px 40px 24px"><h1 style="margin:0 0 16px;font-size:28px;line-height:34px;` +
    `font-weight:700;color:${STYLE.graphite}">${escapeHtml(heading)}</h1>${content}</td></tr></table>` +
    `<p style="margin:24px 16px 0;font-size:13px;line-height:20px;color:${STYLE.muted}">guestit. one &nbsp;·&nbsp; ` +
    `One OS for every guest journey.</p></td></tr></table></body></html>`;
  return { subject, text: emailText(locale, template, body, values), html, fromName: EMAIL_FROM_NAME };
}

function fillEmail(text: string, values: Record<string, string>): string {
  return text.replace(/\{([a-z]+)\}/g, (match, name: string) => values[name] ?? match);
}
