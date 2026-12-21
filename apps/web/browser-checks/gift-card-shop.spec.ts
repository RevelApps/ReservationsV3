import { defaultWidgetDesign } from '@guestit/contracts';
import { expect, test, type Page } from '@playwright/test';

// FEAT-025 P2 (ADR 0020, Proposed): the online shop /shop/<slug>, the
// simulated provider's test checkout and the return page, on the built app
// with contract-shaped synthetic responses; not a backend, payment or
// integration claim. Guests buy on a phone, so 390 px first; no sideways
// scroll at any width.
const SLUG = 'de-gouden-lepel';
const TOKEN = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_AbCdE';
const ORIGIN = 'http://127.0.0.1:4183';

const location = {
  name: 'De Gouden Lepel',
  town: 'Utrecht',
  phone: '030 123 4567',
  timeZone: 'Europe/Amsterdam',
  openingHours: [],
  today: '2026-12-11',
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
  reservationTypes: [],
};
const product = {
  id: '0192f0a0-0000-7000-8000-00000000d101',
  kind: 'gift_card',
  name: 'Cadeaubon',
  description: 'Voor een avond uit bij De Gouden Lepel',
  currency: 'EUR',
  amountsCents: [2500, 5000, 7500],
  customMinCents: 1000,
  customMaxCents: 25000,
  priceCents: null,
  guests: null,
  includes: null,
  validityMonths: 12,
  messageEnabled: true,
  designColour: null,
  shared: false,
};
const shop = {
  restaurant: 'De Gouden Lepel',
  open: true,
  simulated: true,
  currency: 'EUR',
  language: 'nl',
  withdrawalDays: 14,
  products: [
    product,
    {
      ...product,
      id: '0192f0a0-0000-7000-8000-00000000d102',
      kind: 'package',
      name: 'Chef’s menu met wijn',
      description: null,
      amountsCents: [],
      customMinCents: null,
      customMaxCents: null,
      priceCents: 17900,
      guests: 2,
      includes: 'Vijf gangen, bijpassende wijnen en koffie',
      validityMonths: 6,
      messageEnabled: false,
    },
  ],
  // DR-174 (e): the location's own text after the generated terms.
  termsExtra: 'Niet inwisselbaar voor contant geld. Bij verlies of diefstal kunnen we de bon niet vervangen.',
};
const order = (status: string) => ({
  status,
  kind: 'gift_card',
  productName: 'Cadeaubon',
  currency: 'EUR',
  amountCents: 5000,
  recipientName: 'Sanne Vermeer',
  emailMasked: 'a***@example.test',
  simulated: true,
});

async function scenario(page: Page) {
  // The order is open until the test checkout settles it; then paid once, then issued.
  let settled = false;
  let asked = 0;
  await page.route(/^https?:\/\/[^/]+\/api\//, async (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\/api/, '');
    const method = route.request().method();
    let body: unknown;
    let status = 200;
    if (path === `/public/book/${SLUG}`) body = location;
    else if (path === `/public/shop/${SLUG}`) body = shop;
    else if (method === 'POST' && path === `/public/shop/${SLUG}/orders`) {
      status = 201;
      body = { orderToken: TOKEN, redirectUrl: `${ORIGIN}/shop/${SLUG}/order/${TOKEN}?simulated=1`, status: 'open' };
    } else if (method === 'POST' && path === `/public/shop/${SLUG}/orders/${TOKEN}/simulate`) {
      settled = true;
      body = order('paid');
    } else if (path === `/public/shop/${SLUG}/orders/${TOKEN}`)
      body = order(settled ? (asked++ === 0 ? 'paid' : 'issued') : 'open');
    if (body === undefined)
      return route.fulfill({ status: 404, json: { error: { type: 'not_found', code: 'NOT_FOUND', message: path } } });
    return route.fulfill({ status, json: body });
  });
}

async function noSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

for (const width of [390, 768]) {
  test(`the shop, the test checkout and the return page at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await scenario(page);
    const shots = `test-results/cms-ui/gift-card-shop`;

    await page.goto(`/shop/${SLUG}`);
    await expect(page.getByRole('heading', { name: 'Cadeaubonnen van De Gouden Lepel' })).toBeVisible();
    await expect(page.getByRole('note')).toHaveText('Testomgeving — er wordt niet echt betaald.');
    await page.getByRole('radio', { name: /Cadeaubon/ }).click();
    await page.getByRole('button', { name: /€\s50,00/ }).click();
    await page.getByLabel('Je naam').fill('Anna de Boer');
    await page.getByLabel('Je e-mailadres').fill('anna@example.test');
    await page.getByLabel('Voor wie (optioneel)').fill('Sanne Vermeer');
    await page.getByLabel('Persoonlijke boodschap (optioneel)').fill('Gefeliciteerd!');
    await expect(page.getByTestId('gc-terms').getByText('Geldig tot 12 maanden na aankoop.')).toBeVisible();
    await expect(page.getByTestId('gc-terms-extra')).toContainText('Niet inwisselbaar voor contant geld.');
    await page.getByRole('checkbox', { name: /Ik ga akkoord met de voorwaarden/ }).check();
    await noSidewaysScroll(page);
    await page.screenshot({ path: `${shots}/shop-${width}.png`, fullPage: true });

    await page.getByRole('button', { name: 'Betalen' }).click();
    await expect(page).toHaveURL(new RegExp(`/shop/${SLUG}/order/${TOKEN}\\?simulated=1$`));
    await expect(page.getByRole('heading', { name: 'Testbetaling' })).toBeVisible();
    await noSidewaysScroll(page);
    await page.screenshot({ path: `${shots}/test-checkout-${width}.png`, fullPage: true });

    await page.getByRole('button', { name: 'Betaling gelukt' }).click();
    await expect(page.getByRole('heading', { name: 'Je bon is verstuurd' })).toBeVisible({ timeout: 10_000 });
    await expect(page).toHaveURL(new RegExp(`/shop/${SLUG}/order/${TOKEN}$`));
    await expect(page.getByText(/a\*\*\*@example\.test/)).toBeVisible();
    await noSidewaysScroll(page);
    await page.screenshot({ path: `${shots}/issued-${width}.png`, fullPage: true });
  });
}
