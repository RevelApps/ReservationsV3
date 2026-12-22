import { defaultWidgetDesign } from '@guestit/contracts';
import { expect, test, type Page } from '@playwright/test';
import { crc32, deflateSync } from 'node:zlib';

// FEAT-025 P1 slice 3c: the guest's side — the code on the booking page and
// the public voucher page /bon/<token> — on the built app with contract-shaped
// synthetic responses; not a backend or integration claim. Guests open these
// on a phone, so 390 px first; no sideways scroll at any width.
const SLUG = 'de-gouden-lepel';
const TOKEN = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_AbCdE';
const TODAY = '2026-11-20';
const PACKAGE_TYPE = '0192f0a0-0000-7000-8000-00000000c021';

const location = {
  name: 'De Gouden Lepel',
  town: 'Utrecht',
  phone: '030 123 4567',
  timeZone: 'Europe/Amsterdam',
  openingHours: [],
  today: TODAY,
  onlineMaxParty: 8,
  groupRequestsEnabled: true,
  leadMinutes: 60,
  horizonDays: 90,
  cancelHours: 24,
  languages: ['nl', 'en', 'de', 'fr'],
  defaultLanguage: 'nl',
  widget: {
    style: 'classic',
    accent: '#7D7B57',
    headings: 'serif',
    corners: 12,
    askPhone: false,
    askOccasion: true,
    askNote: true,
    askMarketing: true,
    fullerTimesHint: false,
    showOffers: true,
  },
  design: defaultWidgetDesign({ accent: '#7D7B57', headings: 'serif', corners: 12 }),
  deposit: null,
  offers: [],
  siblings: [],
  publicBooking: 'open',
  bookingClosed: false,
  notices: [],
  menus: [],
  captcha: { provider: 'test' },
  bookingExperiences: false,
  google: 'open',
  reservationTypes: [{ id: PACKAGE_TYPE, name: 'Kerst', translations: {}, weekdays: [] }],
};
const month = (m: string) => ({
  locationId: '0192f0a0-0000-7000-8000-0000000000b1',
  month: m,
  partySize: 4,
  channel: 'online',
  partyRoute: 'book',
  days: Array.from({ length: 28 }, (_, i) => {
    const date = `${m}-${String(i + 1).padStart(2, '0')}`;
    return { date, status: date < TODAY ? 'outside' : 'bookable' };
  }),
  today: TODAY,
  horizonEnd: '2027-02-18',
  indicative: true,
  computedAt: '2026-11-20T09:00:00.000Z',
});
const slot = (time: string) => ({
  time,
  occurrence: null,
  startAt: `2026-11-20T${String(Number(time.slice(0, 2)) - 1).padStart(2, '0')}:${time.slice(3)}:00.000Z`,
  durationMinutes: 120,
  shortened: false,
  route: 'book',
});
const voucher = {
  restaurant: 'De Gouden Lepel',
  kind: 'package',
  productName: 'Chef’s menu met wijn',
  packageGuests: 2,
  packageIncludes: 'Vijf gangen, bijpassende wijnen en koffie',
  currency: 'EUR',
  initialCents: 17900,
  balanceCents: 17900,
  status: 'active',
  expiresOn: '2027-12-01',
  recipientName: 'Sanne Vermeer',
  message: 'Gefeliciteerd met jullie jubileum!\nGeniet ervan.',
  language: 'nl',
  bookingUrl: `http://127.0.0.1:4183/book/${SLUG}`,
  // The voucher design (DR-171 e): the product's colour and image.
  designColour: '#8C2F39',
  hasImage: true,
  // DR-174 (e): what the page's terms are generated from.
  validityMonths: 12,
  shared: false,
  paidOnline: true,
  termsExtra: 'Niet inwisselbaar voor contant geld.',
};
// A 1×1 PNG stands in for the QR image.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

/** The product's design image: a 600×300 warm gradient PNG, written here so no file is needed. */
function photo(): Buffer {
  const [w, h] = [600, 300];
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const at = y * (w * 3 + 1) + 1 + x * 3;
      raw[at] = 200 + Math.round((55 * x) / w);
      raw[at + 1] = 120 + Math.round((80 * y) / h);
      raw[at + 2] = 60;
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body) >>> 0, 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(w, 0);
  header.writeUInt32BE(h, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
const PHOTO = photo();

async function scenario(page: Page) {
  await page.route(/^https?:\/\/[^/]+\/api\//, async (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\/api/, '');
    if (path.endsWith('/qr.png')) return route.fulfill({ contentType: 'image/png', body: PNG });
    if (path === `/public/vouchers/${TOKEN}/image`) return route.fulfill({ contentType: 'image/png', body: PHOTO });
    let body: unknown;
    if (path === `/public/vouchers/${TOKEN}`) body = voucher;
    else if (path === `/public/book/${SLUG}`) body = location;
    else if (path.endsWith('/availability/month'))
      body = month(new URL(route.request().url()).searchParams.get('month') ?? '2026-11');
    else if (path.endsWith('/availability'))
      body = {
        locationId: '0192f0a0-0000-7000-8000-0000000000b1',
        date: TODAY,
        partySize: 4,
        channel: 'online',
        status: 'bookable',
        partyRoute: 'book',
        slots: [slot('18:00'), slot('18:30'), slot('19:00'), slot('19:30')],
        indicative: true,
        computedAt: '2026-11-20T09:00:00.000Z',
      };
    else if (path.endsWith('/gift-card-check'))
      body = {
        kind: 'package',
        productName: 'Kerstarrangement',
        packageGuests: 4,
        packageIncludes: 'Viergangenmenu',
        reservationTypeId: PACKAGE_TYPE,
        currency: 'EUR',
        balanceCents: 0,
        expiresOn: '2026-12-24',
      };
    if (body === undefined)
      return route.fulfill({ status: 404, json: { error: { type: 'not_found', code: 'NOT_FOUND', message: path } } });
    return route.fulfill({ json: body });
  });
}

async function noSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

for (const width of [390, 768]) {
  test(`the voucher page and the code field at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await scenario(page);

    await page.goto(`/bon/${TOKEN}`);
    await expect(page.getByRole('heading', { name: 'Je cadeaubon van De Gouden Lepel' })).toBeVisible();
    await expect(page.getByRole('img', { name: 'QR-code van je bon' })).toBeVisible();
    const image = page.getByRole('img', { name: 'Afbeelding bij de bon van De Gouden Lepel' });
    await expect(image).toBeVisible();
    expect(await image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(600);
    // The card takes the product's colour, with white text on this dark red.
    const card = page.locator('.pub-voucher-card');
    await expect(card).toHaveCSS('background-color', 'rgb(140, 47, 57)');
    await expect(card).toHaveCSS('color', 'rgb(255, 255, 255)');
    await expect(page.getByRole('link', { name: 'Reserveer' })).toBeVisible();
    // DR-174 (e): the terms of the card's product, and the seller's own text.
    await expect(page.getByTestId('gc-terms').getByText(/Chef’s menu met wijn: voor 2 personen/)).toBeVisible();
    await expect(page.getByTestId('gc-terms-extra')).toHaveText('Niet inwisselbaar voor contant geld.');
    await noSidewaysScroll(page);
    await page.screenshot({ path: `test-results/cms-ui/gift-card-public/voucher-${width}.png`, fullPage: true });

    await page.goto(`/book/${SLUG}`);
    await page.getByRole('button', { name: 'Ik heb een cadeaubon of arrangement' }).click();
    await page.getByLabel('Code van je cadeaubon of arrangement').fill('ABCD-EFGH-JKLM-NPQR');
    await page.getByRole('button', { name: 'Toepassen' }).click();
    await expect(page.getByText(/Arrangement: Kerstarrangement voor 4 personen/)).toBeVisible();
    await expect(page.getByRole('radiogroup', { name: /Waar kom je voor/ })).toHaveCount(0);
    await page.getByRole('button', { name: '19:00' }).click();
    // B37 widget redesign: the party row and the action bar say it; the arrangement stays named above.
    await expect(page.getByText('4 personen', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Verder · 19:00' })).toBeEnabled();
    await noSidewaysScroll(page);
    await page.screenshot({ path: `test-results/cms-ui/gift-card-public/widget-${width}.png`, fullPage: true });
  });
}
