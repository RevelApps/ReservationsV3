import { crc32, inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { renderMessage } from '../notifications/render.ts';
import {
  fillText,
  formatDay,
  formatMoney,
  qrModules,
  qrPng,
  type Voucher,
  VOUCHER_LOCALES,
  voucherImageUrl,
  voucherMessage,
  voucherPageUrl,
  voucherPdf,
  voucherQrUrl,
  winAnsi,
} from './voucher.ts';

const TOKEN = 'a'.repeat(43);
const giftCard: Voucher = {
  locale: 'nl',
  restaurant: 'Brasserie De Haven',
  kind: 'gift_card',
  productName: 'Cadeaubon',
  packageGuests: null,
  packageIncludes: null,
  currency: 'EUR',
  initialCents: 5000,
  expiresOn: '2027-12-31',
  recipientName: null,
  message: null,
  code: 'ABCD-EFGH-JKLM-NPQR',
  pageUrl: voucherPageUrl('https://book.example.test/', TOKEN),
};
const pkg: Voucher = {
  ...giftCard,
  kind: 'package',
  productName: 'Chef’s menu met wijn',
  packageGuests: 2,
  packageIncludes: 'Vijf gangen, bijpassende wijnen en koffie',
  initialCents: 17900,
  recipientName: 'Sanne',
  message: 'Gefeliciteerd!\nGeniet ervan.',
};

const placeholders = (text: string) => [...text.matchAll(/\{([a-z]+)\}/g)].map((m) => m[1]).sort();

describe('voucher texts (FEAT-025)', () => {
  it('every language has every text, with the placeholders of Dutch', () => {
    const flat = (value: unknown, prefix = ''): [string, string][] =>
      typeof value === 'string'
        ? [[prefix, value]]
        : Object.entries(value as object).flatMap(([key, inner]) => flat(inner, prefix ? `${prefix}.${key}` : key));
    const nl = new Map(flat(VOUCHER_LOCALES.nl));
    for (const locale of ['en', 'de', 'fr'] as const) {
      const other = new Map(flat(VOUCHER_LOCALES[locale]));
      expect([...other.keys()].sort(), locale).toEqual([...nl.keys()].sort());
      for (const [key, text] of other) {
        expect(text.trim(), `${locale}.${key}`).not.toBe('');
        expect(placeholders(text), `${locale}.${key}`).toEqual(placeholders(nl.get(key)!));
      }
    }
  });

  it('formats money and the last day in the voucher’s language, without a time zone shift', () => {
    expect(formatMoney(5000, 'EUR', 'nl')).toMatch(/€\s?50,00/);
    expect(formatMoney(5000, 'EUR', 'en')).toBe('€50.00');
    expect(formatDay('2027-12-31', 'nl')).toBe('31 december 2027');
    expect(formatDay('2027-01-01', 'en')).toBe('1 January 2027');
    expect(fillText('Voor {guests} personen {missing}', { guests: '2' })).toBe('Voor 2 personen {missing}');
  });

  it('builds the public addresses from the configured base, never from the code', () => {
    expect(voucherPageUrl('https://book.example.test///', TOKEN)).toBe(`https://book.example.test/bon/${TOKEN}`);
    expect(voucherQrUrl('https://book.example.test', TOKEN)).toBe(
      `https://book.example.test/api/public/vouchers/${TOKEN}/qr.png`,
    );
  });
});

describe('the voucher e-mail', () => {
  it('leaves out the recipient and message lines when there are none', () => {
    const message = voucherMessage(giftCard, 'Jan', 'https://qr.example.test/q.png');
    expect(message.text.subject).toBe('Je cadeaubon van {restaurant}');
    expect(message.text.body).not.toContain('{recipient}');
    expect(message.text.body).not.toContain('{message}');
    expect(message.text.body).not.toMatch(/\n{3,}/);
    expect(message.block.headline).toMatch(/50,00/);
    expect(message.block.code).toBe('ABCD-EFGH-JKLM-NPQR');
  });

  it('a package shows its name, guests and contents, the recipient and the message on one line', () => {
    const message = voucherMessage(pkg, 'Jan', 'https://qr.example.test/q.png');
    expect(message.text.body).toContain('Voor: {recipient}');
    expect(message.values.message).toBe('Gefeliciteerd! Geniet ervan.');
    expect(message.block.headline).toBe('Chef’s menu met wijn');
    expect(message.block.lines).toEqual([
      'Voor 2 personen',
      'Vijf gangen, bijpassende wijnen en koffie',
      'Voor Sanne',
      'Geldig tot en met 31 december 2027',
    ]);
  });

  it('renders the card in the e-mail with every value escaped and only http(s) addresses', () => {
    const hostile: Voucher = { ...pkg, recipientName: '<script>x</script>', message: '<img src=x onerror=1>' };
    const message = voucherMessage(hostile, '"><b>Jan', 'javascript:alert(1)');
    const rendered = renderMessage('nl', message.text, message.values, {
      look: null,
      logo: null,
      heading: null,
      promotion: null,
      actions: null,
      voucher: message.block,
    });
    expect(rendered.html).not.toContain('<script>');
    expect(rendered.html).not.toContain('<img src=x');
    expect(rendered.html).not.toContain('javascript:');
    expect(rendered.html).toContain('&lt;script&gt;');
    expect(rendered.html).toContain('ABCD-EFGH-JKLM-NPQR');
    expect(rendered.html).toContain(`/bon/${TOKEN}`);
    expect(rendered.text).toContain('Je code: ABCD-EFGH-JKLM-NPQR');
    expect(rendered.subject).toBe('Je arrangement bij Brasserie De Haven');
  });
});

describe('the QR code', () => {
  it('has the three finder patterns of a QR symbol', () => {
    const modules = qrModules(giftCard.pageUrl);
    const n = modules.length;
    expect((n - 17) % 4).toBe(0);
    for (const [r, c] of [
      [0, 0],
      [0, n - 7],
      [n - 7, 0],
    ] as const) {
      expect(modules[r]!.slice(c, c + 7).every(Boolean)).toBe(true);
      expect(modules[r + 1]![c + 1]).toBe(false);
      expect(modules[r + 3]![c + 3]).toBe(true);
    }
    expect(qrModules(giftCard.pageUrl)).toEqual(modules);
  });

  it('is a valid greyscale PNG with a quiet zone and correct checksums', () => {
    const png = qrPng(giftCard.pageUrl, 4);
    expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const chunks: { type: string; data: Buffer }[] = [];
    for (let at = 8; at < png.length;) {
      const length = png.readUInt32BE(at);
      const type = png.toString('latin1', at + 4, at + 8);
      const data = png.subarray(at + 8, at + 8 + length);
      expect(png.readUInt32BE(at + 8 + length), type).toBe(crc32(png.subarray(at + 4, at + 8 + length)) >>> 0);
      chunks.push({ type, data });
      at += 12 + length;
    }
    expect(chunks.map((chunk) => chunk.type)).toEqual(['IHDR', 'IDAT', 'IEND']);
    const size = (qrModules(giftCard.pageUrl).length + 8) * 4;
    expect(chunks[0]!.data.readUInt32BE(0)).toBe(size);
    expect(chunks[0]!.data.readUInt32BE(4)).toBe(size);
    const pixels = inflateSync(chunks[1]!.data);
    expect(pixels.length).toBe((size + 1) * size);
    const at = (x: number, y: number) => pixels[y * (size + 1) + 1 + x];
    expect(at(0, 0)).toBe(255); // quiet zone
    expect(at(16, 16)).toBe(0); // the top-left finder pattern starts after four modules
  });
});

describe('the voucher PDF', () => {
  const read = (pdf: Buffer) => pdf.toString('latin1');

  it('is a one-page PDF whose cross-reference table points at its objects', () => {
    const pdf = read(voucherPdf(pkg));
    expect(pdf.startsWith('%PDF-1.4\n')).toBe(true);
    expect(pdf.trimEnd().endsWith('%%EOF')).toBe(true);
    const startxref = Number(/startxref\n(\d+)\n/.exec(pdf)![1]);
    expect(pdf.slice(startxref, startxref + 4)).toBe('xref');
    const entries = [...pdf.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    expect(entries).toHaveLength(9);
    entries.forEach((offset, i) => expect(pdf.slice(offset, offset + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
    expect(pdf).toContain('/Count 1');
    const length = Number(/<< \/Length (\d+) >>\nstream\n/.exec(pdf)![1]);
    const body = pdf.slice(pdf.indexOf('stream\n') + 7);
    expect(body.slice(length, length + 10)).toBe('\nendstream');
  });

  it('shows the code and the texts, all as hex strings, so a message cannot break out', () => {
    const hostile = { ...pkg, message: 'a) Tj (b\\) ET' };
    const pdf = read(voucherPdf(hostile));
    const hexOf = (text: string) => winAnsi(text).toString('hex').toUpperCase();
    expect(pdf).toContain(hexOf('ABCD-EFGH-JKLM-NPQR'));
    expect(pdf).toContain(hexOf('Toon deze code bij je bezoek.'));
    expect(pdf).not.toContain('a) Tj (b');
    expect(pdf).toContain(hexOf('Brasserie De Haven'));
  });

  it('encodes text as WinAnsi: euro and quotes kept, other characters as "?"', () => {
    expect(winAnsi('€ é ’ “”')).toEqual(Buffer.from([0x80, 0x20, 0xe9, 0x20, 0x92, 0x20, 0x93, 0x94]));
    expect(winAnsi('Ж😀\n')).toEqual(Buffer.from([0x3f, 0x3f, 0x20]));
    expect(winAnsi('€ 50,00')).toEqual(Buffer.from([0x80, 0x20, 0x35, 0x30, 0x2c, 0x30, 0x30]));
  });

  it('is the same for the same voucher, and differs by language', () => {
    expect(voucherPdf(giftCard)).toEqual(voucherPdf(giftCard));
    expect(read(voucherPdf({ ...giftCard, locale: 'fr' }))).toContain(
      winAnsi('Carte cadeau').toString('hex').toUpperCase(),
    );
  });
});

describe('the expiry reminder (FEAT-025 slice 3; DR-170)', () => {
  it('names the last day and the balance left; the card shows what is left, with the code', () => {
    const message = voucherMessage(
      { ...giftCard, balanceCents: 3000 },
      'Anna',
      voucherQrUrl('https://b.test', TOKEN),
      'reminder',
    );
    const rendered = renderMessage('nl', message.text, message.values, { voucher: message.block } as never);
    expect(rendered.subject).toBe('Je cadeaubon van Brasserie De Haven verloopt op 31 december 2027');
    expect(rendered.text).toContain(`Er staat nog ${formatMoney(3000, 'EUR', 'nl')} op.`);
    expect(rendered.text).not.toContain('Voor:');
    expect(message.block.headline).toBe(formatMoney(3000, 'EUR', 'nl'));
    expect(message.block.code).toBe('ABCD-EFGH-JKLM-NPQR');
  });

  it('a package reminder names the package and its guests', () => {
    const message = voucherMessage(pkg, 'Anna', 'https://b.test/qr.png', 'reminder');
    expect(message.text.subject).toContain('arrangement');
    const body = fillText(message.text.body, message.values);
    expect(body).toContain('Chef’s menu met wijn voor 2 personen');
    expect(body).toContain('Voor: Sanne');
  });
});

describe('the voucher design (FEAT-025; DR-171 e)', () => {
  const layout = { look: null, logo: null, heading: null, promotion: null, actions: null };
  const imageUrl = voucherImageUrl('https://book.example.test/', TOKEN);
  const read = (pdf: Buffer) => pdf.toString('latin1');

  it('serves the image behind the same base address as the QR', () => {
    expect(imageUrl).toBe(`https://book.example.test/api/public/vouchers/${TOKEN}/image`);
  });

  it('puts the image on top of the e-mail card and uses the colour as its accent', () => {
    const message = voucherMessage(
      { ...giftCard, colour: '#AA3366', imageUrl },
      'Jan',
      'https://qr.example.test/q.png',
    );
    expect(message.block.imageUrl).toBe(imageUrl);
    expect(message.block.accent).toBe('#AA3366');
    const html = renderMessage('nl', message.text, message.values, { ...layout, voucher: message.block }).html;
    expect(html).toContain('border:2px solid #AA3366');
    expect(html).toContain(`<img src="${imageUrl}"`);
    expect(html.indexOf(`<img src="${imageUrl}"`)).toBeLessThan(html.indexOf('ABCD-EFGH-JKLM-NPQR'));
  });

  it('without a design the card follows the look and shows no image', () => {
    const message = voucherMessage(giftCard, 'Jan', 'https://qr.example.test/q.png');
    expect(message.block.imageUrl).toBeNull();
    expect(message.block.accent).toBeNull();
    const html = renderMessage('nl', message.text, message.values, { ...layout, voucher: message.block }).html;
    expect(html).toContain('border:2px solid #1f5f4a');
    expect(html).not.toContain('/image"');
  });

  it('never lets a colour or an address break out of the fixed layout', () => {
    const message = voucherMessage(
      { ...giftCard, colour: 'red;background:url(x)', imageUrl: 'javascript:alert(1)' },
      'Jan',
      'https://qr.example.test/q.png',
    );
    expect(message.block.accent).toBeNull();
    const forced = { ...message.block, accent: 'red;x:y' };
    const html = renderMessage('nl', message.text, message.values, { ...layout, voucher: forced }).html;
    expect(html).not.toContain('red;');
    expect(html).not.toContain('javascript:');
  });

  it('the PDF draws its band and frame in the colour and embeds no image', () => {
    const plain = read(voucherPdf(giftCard));
    const coloured = read(voucherPdf({ ...giftCard, colour: '#FF0000', imageUrl }));
    expect(plain).toContain('0.8 G 1 w');
    expect(plain).not.toMatch(/ rg | RG /);
    expect(coloured).toContain('1 0 0 rg');
    expect(coloured).toContain('1 0 0 RG 2 w');
    expect(coloured).not.toContain('/XObject');
    expect(coloured).not.toContain('/Image');
    expect(coloured).not.toContain(winAnsi(imageUrl).toString('hex').toUpperCase());
    // An invalid colour is ignored: the grey frame of a voucher without a design.
    expect(read(voucherPdf({ ...giftCard, colour: 'nope' }))).toBe(plain);
  });
});
