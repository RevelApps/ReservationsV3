import { crc32, deflateSync } from 'node:zlib';
import { type Locale, localeTag } from '@guestit/contracts';
import qrcode from 'qrcode-generator';
import de from './locales/de.json';
import en from './locales/en.json';
import fr from './locales/fr.json';
import nl from './locales/nl.json';

/**
 * The voucher of a gift card or package (FEAT-025 § 3.3; registers DR-164,
 * DR-168): the texts of the voucher e-mail in four languages, the QR of the
 * public voucher page (as a PNG for the e-mail, as vector squares in the PDF)
 * and the printable PDF. The QR pattern comes from `qrcode-generator` (the one
 * dependency the product owner approved on 2026-12-11); the PNG and the PDF
 * are written here with what Node.js has, so nothing else is needed.
 *
 * The code is shown on the voucher — that is its purpose — so a voucher is
 * made only on request (sending, printing) and never stored or logged.
 */

export const VOUCHER_LOCALES = { nl, en, de, fr } as const;

export type VoucherKind = 'gift_card' | 'package';

export interface Voucher {
  locale: Locale;
  restaurant: string;
  kind: VoucherKind;
  productName: string;
  packageGuests: number | null;
  packageIncludes: string | null;
  currency: string;
  initialCents: number;
  /** YYYY-MM-DD, the last day it can be used. */
  expiresOn: string;
  recipientName: string | null;
  message: string | null;
  /** Formatted in groups: ABCD-EFGH-JKLM-NPQR. */
  code: string;
  /** The public voucher page; the QR leads there. */
  pageUrl: string;
  /** Slice 3: the balance today, for the expiry reminder (left out: the voucher itself). */
  balanceCents?: number;
  /**
   * Voucher design (DR-171 e): the product's colour (#RRGGBB) — the e-mail card's accent and the PDF's
   * band and frame. Null or left out: the e-mail follows the widget look, the PDF stays grey.
   */
  colour?: string | null;
  /** Voucher design: the product's image for the e-mail (never in the PDF); null or left out: none. */
  imageUrl?: string | null;
}

const COLOUR = /^#[0-9A-Fa-f]{6}$/;

/**
 * What a sealed value of a card is bound to (DR-168): the code to the card id,
 * the public link token to `<card id>/link`, so the two cannot be swapped.
 */
export function voucherLinkBinding(cardId: string): string {
  return `${cardId}/link`;
}

/** The public voucher page of the web app (PUBLIC_BOOKING_BASE_URL + /bon/<token>). */
export function voucherPageUrl(publicBaseUrl: string, token: string): string {
  return `${publicBaseUrl.replace(/\/+$/, '')}/bon/${token}`;
}

/** The QR image of the public page, served by the api behind the same address. */
export function voucherQrUrl(publicBaseUrl: string, token: string): string {
  return `${publicBaseUrl.replace(/\/+$/, '')}/api/public/vouchers/${token}/qr.png`;
}

/** Voucher design (DR-171 e): the product's image, served by the api behind the same address. */
export function voucherImageUrl(publicBaseUrl: string, token: string): string {
  return `${publicBaseUrl.replace(/\/+$/, '')}/api/public/vouchers/${token}/image`;
}

const PLACEHOLDER = /\{([a-z]+)\}/g;

export function fillText(text: string, values: Partial<Record<string, string>>): string {
  return text.replace(PLACEHOLDER, (match, name: string) => values[name] ?? match);
}

/** "€ 50,00" / "€50.00" in the voucher's language. */
export function formatMoney(cents: number, currency: string, locale: Locale): string {
  return new Intl.NumberFormat(localeTag(locale), { style: 'currency', currency }).format(cents / 100);
}

/** "31 december 2027" — a calendar day, not an instant, so no time zone shifts it. */
export function formatDay(day: string, locale: Locale): string {
  return new Intl.DateTimeFormat(localeTag(locale), {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
}

// ── The e-mail ──────────────────────────────────────────────────────────────

/** Lines whose placeholder has no value are left out (no "For:" without a recipient). */
const OPTIONAL = ['recipient', 'message'] as const;

export interface VoucherMessage {
  text: { subject: string; body: string };
  values: Partial<Record<string, string>> & { restaurant: string };
  /** The voucher card under the text: rendered by the e-mail layout (FEAT-022), every value escaped there. */
  block: VoucherBlock;
}

export interface VoucherBlock {
  title: string;
  /** The value (gift card) or the package's name. */
  headline: string;
  lines: string[];
  codeLabel: string;
  code: string;
  qrUrl: string;
  button: { label: string; url: string };
  /** Voucher design (DR-171 e): the product's image on top of the card, or null. */
  imageUrl: string | null;
  /** Voucher design: the product's colour as the card's accent, or null (the widget look's accent). */
  accent: string | null;
}

/** The voucher e-mail's text and card; `qrUrl` is the public QR image of the page. */
export function voucherMessage(
  voucher: Voucher,
  buyerName: string,
  qrUrl: string,
  /** Slice 3 (DR-170): the expiry reminder — the same card, with the balance left and a reminder text. */
  mode: 'voucher' | 'reminder' = 'voucher',
): VoucherMessage {
  const texts = VOUCHER_LOCALES[voucher.locale];
  const reminder = mode === 'reminder';
  const balance = voucher.balanceCents ?? voucher.initialCents;
  const values: VoucherMessage['values'] = {
    restaurant: voucher.restaurant,
    name: buyerName,
    value: formatMoney(voucher.initialCents, voucher.currency, voucher.locale),
    product: voucher.productName,
    guests: voucher.packageGuests === null ? '' : String(voucher.packageGuests),
    expires: formatDay(voucher.expiresOn, voucher.locale),
    recipient: voucher.recipientName ?? '',
    message: voucher.message?.replace(/\s*\n\s*/g, ' ') ?? '',
    balance: formatMoney(balance, voucher.currency, voucher.locale),
  };
  const empty = OPTIONAL.filter((name) => !values[name]);
  const body = (reminder ? texts.reminder.body : texts.body)[voucher.kind]
    .split('\n')
    .filter((line) => !empty.some((name) => line.includes(`{${name}}`)))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');
  return {
    text: { subject: (reminder ? texts.reminder.subject : texts.subject)[voucher.kind], body },
    values,
    block: {
      ...cardText(reminder ? { ...voucher, initialCents: balance } : voucher),
      codeLabel: texts.codeLabel,
      code: voucher.code,
      qrUrl,
      button: { label: texts.show, url: voucher.pageUrl },
      imageUrl: voucher.imageUrl ?? null,
      accent: voucher.colour && COLOUR.test(voucher.colour) ? voucher.colour : null,
    },
  };
}

/** What the voucher says, shared by the e-mail and the PDF. */
function cardText(voucher: Voucher): { title: string; headline: string; lines: string[] } {
  const texts = VOUCHER_LOCALES[voucher.locale];
  const lines: string[] = [];
  if (voucher.kind === 'package') {
    lines.push(fillText(texts.forGuests, { guests: String(voucher.packageGuests ?? '') }));
    if (voucher.packageIncludes) lines.push(voucher.packageIncludes);
  }
  if (voucher.recipientName) lines.push(fillText(texts.forRecipient, { recipient: voucher.recipientName }));
  lines.push(fillText(texts.validUntil, { date: formatDay(voucher.expiresOn, voucher.locale) }));
  return {
    title: texts.title[voucher.kind],
    headline:
      voucher.kind === 'gift_card'
        ? formatMoney(voucher.initialCents, voucher.currency, voucher.locale)
        : voucher.productName,
    lines,
  };
}

// ── The QR code ─────────────────────────────────────────────────────────────

/** The dark modules of the QR of `text` (error correction M: still readable with 15 % damaged). */
export function qrModules(text: string): boolean[][] {
  const qr = qrcode(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();
  const size = qr.getModuleCount();
  return Array.from({ length: size }, (_, row) => Array.from({ length: size }, (_, col) => qr.isDark(row, col)));
}

/** The QR as a greyscale PNG: `scale` pixels per module and the standard quiet zone of four modules. */
export function qrPng(text: string, scale = 8): Buffer {
  const modules = qrModules(text);
  const quiet = 4;
  const size = (modules.length + 2 * quiet) * scale;
  const raw = Buffer.alloc((size + 1) * size, 0xff);
  for (let y = 0; y < size; y++) {
    raw[y * (size + 1)] = 0; // filter type: none
    const row = Math.floor(y / scale) - quiet;
    if (row < 0 || row >= modules.length) continue;
    for (let x = 0; x < size; x++) {
      const col = Math.floor(x / scale) - quiet;
      if (col >= 0 && col < modules.length && modules[row]![col]) raw[y * (size + 1) + 1 + x] = 0;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 0, 0, 0, 0], 8); // 8-bit greyscale, deflate, no filter set, no interlace
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0, 0);
  return Buffer.concat([length, body, crc]);
}

// ── The PDF ─────────────────────────────────────────────────────────────────

/**
 * Text in the PDF's standard fonts uses WinAnsiEncoding: Latin-1 plus the
 * typographic characters of 0x80–0x9F. A character outside it prints as "?".
 */
const WIN_ANSI_EXTRA: Record<string, number> = {
  '€': 0x80,
  '‚': 0x82,
  ƒ: 0x83,
  '„': 0x84,
  '…': 0x85,
  '†': 0x86,
  '‡': 0x87,
  ˆ: 0x88,
  '‰': 0x89,
  Š: 0x8a,
  '‹': 0x8b,
  Œ: 0x8c,
  Ž: 0x8e,
  '‘': 0x91,
  '’': 0x92,
  '“': 0x93,
  '”': 0x94,
  '•': 0x95,
  '–': 0x96,
  '—': 0x97,
  '˜': 0x98,
  '™': 0x99,
  š: 0x9a,
  '›': 0x9b,
  œ: 0x9c,
  ž: 0x9e,
  Ÿ: 0x9f,
};

export function winAnsi(text: string): Buffer {
  const bytes: number[] = [];
  for (const char of text.normalize('NFC')) {
    const code = char.codePointAt(0)!;
    if (code >= 0x20 && code <= 0x7e) bytes.push(code);
    // A no-break space ("€ 50,00" from Intl) prints with no width in some viewers: a plain space.
    else if (code === 0xa0) bytes.push(0x20);
    else if (code > 0xa0 && code <= 0xff) bytes.push(code);
    else if (WIN_ANSI_EXTRA[char] !== undefined) bytes.push(WIN_ANSI_EXTRA[char]);
    else if (code === 0x0a || code === 0x0d || code === 0x09 || code === 0x202f) bytes.push(0x20);
    else bytes.push(0x3f);
  }
  return Buffer.from(bytes);
}

type Font = 'F1' | 'F2' | 'F3' | 'F4';
const FONTS: Record<Font, string> = {
  F1: 'Helvetica',
  F2: 'Helvetica-Bold',
  F3: 'Helvetica-Oblique',
  F4: 'Courier-Bold',
};

/** An estimate of the width of a line in em (Helvetica's proportions; Courier is 0.6 for every character). */
function widthEm(text: string, font: Font): number {
  if (font === 'F4') return text.length * 0.6;
  let em = 0;
  for (const char of text) {
    if (" il.,;:'!|ftrjI".includes(char)) em += 0.28;
    else if ('mwMW@'.includes(char)) em += 0.84;
    else if (/[A-Z]/.test(char)) em += 0.68;
    else if (/[0-9€]/.test(char)) em += 0.56;
    else em += 0.52;
  }
  return font === 'F2' ? em * 1.05 : em;
}

/** The words of `text` in lines of at most `width` points, at most `maxLines` (the last one ends in "…"). */
function wrap(text: string, font: Font, size: number, width: number, maxLines: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (line && widthEm(next, font) * size > width) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  kept[maxLines - 1] = `${kept[maxLines - 1]!.replace(/\s*\S*$/, '')} …`;
  return kept;
}

const hex = (text: string) => `<${winAnsi(text).toString('hex').toUpperCase()}>`;
const num = (value: number) => (Math.round(value * 100) / 100).toString();
/** "#RRGGBB" as the three 0–1 components of a PDF colour operator. */
const rgb = (colour: string) => [1, 3, 5].map((i) => num(Number.parseInt(colour.slice(i, i + 2), 16) / 255)).join(' ');

/** One A4 page with the voucher in a card at the top, to print and cut or fold. */
export function voucherPdf(voucher: Voucher): Buffer {
  const texts = VOUCHER_LOCALES[voucher.locale];
  const card = cardText(voucher);
  const page = { width: 595.28, height: 841.89 };
  const margin = 56;
  const pad = 28;
  const qrSize = 150;
  const left = margin + pad;
  const top = page.height - margin - pad;
  const qrLeft = page.width - margin - pad - qrSize;
  const textWidth = qrLeft - 24 - left;
  const ops: string[] = [];
  let y = top;
  const text = (value: string, font: Font, size: number, x: number, grey = 0) => {
    ops.push(`${num(grey)} g BT /${font} ${num(size)} Tf 1 0 0 1 ${num(x)} ${num(y)} Tm ${hex(value)} Tj ET`);
  };
  const lines = (value: string, font: Font, size: number, maxLines: number, grey = 0, gap = 1.3) => {
    for (const line of wrap(value, font, size, textWidth, maxLines)) {
      y -= size * gap;
      text(line, font, size, left, grey);
    }
  };

  lines(voucher.restaurant, 'F2', 13, 2, 0.42);
  y -= 10;
  lines(card.title, 'F2', 30, 1, 0, 1.1);
  y -= 6;
  lines(card.headline, 'F2', voucher.kind === 'gift_card' ? 26 : 20, 3, 0, 1.25);
  y -= 4;
  for (const line of card.lines) lines(line, 'F1', 12, 4, 0.2, 1.45);
  if (voucher.message) {
    y -= 6;
    lines(`“${voucher.message.replace(/\s+/g, ' ')}”`, 'F3', 11, 5, 0.3, 1.4);
  }
  y -= 22;
  lines(texts.codeLabel, 'F1', 10, 1, 0.42);
  y -= 4;
  lines(voucher.code, 'F4', 22, 1, 0, 1.2);
  y -= 2;
  lines(texts.instruction, 'F1', 11, 2, 0.2, 1.5);

  // The QR of the public page, top right, with its quiet zone of four modules.
  const modules = qrModules(voucher.pageUrl);
  const unit = qrSize / (modules.length + 8);
  const qrTop = top;
  const squares: string[] = [];
  modules.forEach((row, r) => {
    let c = 0;
    while (c < row.length) {
      if (!row[c]) {
        c++;
        continue;
      }
      const start = c;
      while (c < row.length && row[c]) c++;
      const x = qrLeft + (start + 4) * unit;
      const yy = qrTop - (r + 5) * unit;
      squares.push(`${num(x)} ${num(yy)} ${num((c - start) * unit)} ${num(unit)} re`);
    }
  });
  ops.push(`0 g ${squares.join(' ')} f`);
  let scanY = qrTop - qrSize - 4;
  for (const line of wrap(texts.scan, 'F1', 8, qrSize, 3)) {
    scanY -= 10;
    ops.push(`0.42 g BT /F1 8 Tf 1 0 0 1 ${num(qrLeft)} ${num(scanY)} Tm ${hex(line)} Tj ET`);
  }

  // The card's border, around whatever is lowest; the footer under it. With a design colour
  // (DR-171 e) the frame is drawn in it, with a band along the top edge; no image is embedded.
  const bottom = Math.min(y, scanY) - pad;
  const cardTop = page.height - margin;
  const cardWidth = page.width - 2 * margin;
  const colour = voucher.colour && COLOUR.test(voucher.colour) ? rgb(voucher.colour) : null;
  if (colour) {
    ops.push(`${colour} rg ${num(margin)} ${num(cardTop - 10)} ${num(cardWidth)} 10 re f`);
    ops.push(`${colour} RG 2 w ${num(margin)} ${num(bottom)} ${num(cardWidth)} ${num(cardTop - bottom)} re S`);
  } else {
    ops.push(`0.8 G 1 w ${num(margin)} ${num(bottom)} ${num(cardWidth)} ${num(cardTop - bottom)} re S`);
  }
  ops.push(
    `0.42 g BT /F1 9 Tf 1 0 0 1 ${num(margin)} ${num(bottom - 18)} Tm ${hex(fillText(texts.issuedBy, { restaurant: voucher.restaurant }))} Tj ET`,
  );

  const content = ops.join('\n');
  const fonts = (Object.entries(FONTS) as [Font, string][]).map(([key], i) => `/${key} ${6 + i} 0 R`).join(' ');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(page.width)} ${num(page.height)}] ` +
      `/Resources << /Font << ${fonts} >> >> /Contents 4 0 R >>`,
    `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
    `<< /Title ${hex(`${card.title} ${voucher.restaurant}`)} /Producer (Guestit) >>`,
    ...Object.values(FONTS).map(
      (name) => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`,
    ),
  ];
  let out = '%PDF-1.4\n%âãÏÓ\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) out += `${String(offset).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
