import { expect, test, type Page } from '@playwright/test';

// FEAT-025 P1 slice 3b: the gift card screens on the built app with contract-shaped
// synthetic responses — not a backend or integration claim. Screenshots for the
// sign-off (§ 2 step 7) at desktop and tablet widths; no sideways scroll.
const ORG = '0192f0a0-0000-7000-8000-0000000000a1';
const LOC = '0192f0a0-0000-7000-8000-0000000000b1';
const API = `/orgs/${ORG}/locations/${LOC}`;
const CARD = '0192f0a0-0000-7000-8000-00000000c001';
const PRODUCT = '0192f0a0-0000-7000-8000-00000000d001';
const PACKAGE = '0192f0a0-0000-7000-8000-00000000d002';

const product = (overrides: Record<string, unknown> = {}) => ({
  id: PRODUCT,
  kind: 'gift_card',
  name: 'Cadeaubon',
  description: null,
  currency: 'EUR',
  amountsCents: [2500, 5000, 7500],
  customMinCents: 1000,
  customMaxCents: 25000,
  priceCents: null,
  guests: null,
  includes: null,
  validityMonths: 12,
  reservationTypeId: null,
  expiryReminder: true,
  // The voucher design fields (DR-171 e): the contract requires them.
  designColour: null,
  designImageId: null,
  messageEnabled: true,
  shared: false,
  // DR-174 h: head office's switch on a shared package; the contract requires it.
  locationsMayLinkType: false,
  active: true,
  position: 0,
  version: 1,
  updatedAt: '2026-12-01T10:00:00Z',
  ...overrides,
});
const packageProduct = product({
  id: PACKAGE,
  kind: 'package',
  name: 'Chef’s menu met wijn',
  amountsCents: [],
  customMinCents: null,
  customMaxCents: null,
  priceCents: 17900,
  guests: 2,
  includes: 'Vijf gangen, bijpassende wijnen en koffie',
});
const card = (n: number, overrides: Record<string, unknown> = {}) => ({
  id: `0192f0a0-0000-7000-8000-00000000c${String(n).padStart(3, '0')}`,
  kind: 'gift_card',
  productId: PRODUCT,
  productName: 'Cadeaubon',
  codeLast4: ['NPQR', 'K7WX', 'T3LM', 'Z9QA'][n % 4],
  status: 'active',
  currency: 'EUR',
  initialCents: 5000,
  balanceCents: 3000,
  issuedOn: '2026-12-01',
  expiresOn: '2027-12-01',
  buyerName: 'Anna de Boer',
  recipientName: 'Sanne Vermeer',
  language: 'nl',
  shared: false,
  locationId: LOC,
  version: 2,
  createdAt: '2026-12-01T10:00:00Z',
  ...overrides,
});
const entry = (id: string, kind: string, amountCents: number, balanceAfterCents: number, occurredAt: string) => ({
  id,
  kind,
  amountCents,
  balanceAfterCents,
  businessDate: occurredAt.slice(0, 10),
  locationId: LOC,
  reservationId: null,
  reversesEntryId: null,
  reversedByEntryId: null,
  reason: null,
  expiresOn: null,
  actorUserId: '0192f0a0-0000-7000-8000-0000000000d1',
  actorName: 'Mila Manager',
  occurredAt,
});
const detail = {
  ...card(1, { id: CARD }),
  buyerEmail: 'anna@example.invalid',
  message: 'Gefeliciteerd! Geniet ervan.',
  packageGuests: null,
  packageIncludes: null,
  paymentMethod: 'card',
  entries: [
    entry('0192f0a0-0000-7000-8000-0000000e0001', 'issue', 5000, 5000, '2026-12-01T10:00:00Z'),
    entry('0192f0a0-0000-7000-8000-0000000e0002', 'redeem', -2000, 3000, '2026-12-05T19:00:00Z'),
  ],
  claims: [],
};

async function scenario(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const location = {
    id: LOC,
    organisationId: ORG,
    name: 'Brasserie Demo Haven',
    slug: 'demo-haven',
    publicSlug: 'demo-haven',
    timezone: 'Europe/Amsterdam',
    address: { line: null, postalCode: null, town: 'Utrecht', country: 'NL' },
    phone: null,
    email: null,
    defaultLanguage: 'nl',
    hidePhoneInGuestMessages: false,
    openingHours: [],
    vatNumber: null,
    cocNumber: null,
    externallyOwned: false,
    version: 1,
    createdAt: '2026-09-20T10:00:00Z',
    updatedAt: '2026-09-20T10:00:00Z',
    archivedAt: null,
  };
  await page.route(/^https?:\/\/[^/]+\/api\//, async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^\/api/, '');
    let body: unknown;
    if (path === '/client-config') body = { errorMonitoring: { enabled: false } };
    else if (path === '/me')
      body = {
        user: { id: '0192f0a0-0000-7000-8000-0000000000d1', email: 'mila@example.invalid', name: 'Mila', locale: 'nl' },
        session: {
          id: '0192f0a0-0000-7000-8000-0000000000c1',
          authMethod: 'password',
          activeOrganisationId: null,
          activeLocationId: null,
          trustedDeviceId: null,
          stepUpUntil: null,
          idleExpiresAt: '2099-01-01T00:00:00Z',
          absoluteExpiresAt: '2099-01-02T00:00:00Z',
        },
        memberships: [
          {
            membershipId: '0192f0a0-0000-7000-8000-0000000000e1',
            scope: 'location',
            organisationId: ORG,
            locationId: LOC,
            role: { key: 'location_manager', name: 'Location manager' },
            permissions: [
              'location.read',
              'reservation.read',
              'giftcard.read',
              'giftcard.sell',
              'giftcard.redeem',
              'giftcard.adjust',
              'giftcard.manage',
            ],
          },
        ],
      };
    else if (path === `/orgs/${ORG}/locations`) body = { items: [location] };
    else if (path === API) body = location;
    else if (path === `${API}/gift-cards`)
      body = {
        items: [
          card(1, { id: CARD }),
          card(2, {
            buyerName: 'Restaurant De Gouden Lepel BV',
            recipientName: null,
            balanceCents: 10000,
            initialCents: 10000,
          }),
          card(3, {
            kind: 'package',
            productId: PACKAGE,
            productName: 'Chef’s menu met wijn',
            initialCents: 17900,
            balanceCents: 0,
            status: 'used',
          }),
          card(4, { status: 'expired', balanceCents: 0, expiresOn: '2026-11-30' }),
        ],
        nextCursor: null,
        totals: { currency: 'EUR', soldMonthCents: 127900, redeemedMonthCents: 41250, outstandingCents: 386000 },
      };
    else if (path === `${API}/gift-cards/${CARD}`) body = detail;
    else if (path === `${API}/gift-card-products`) body = { items: [product(), packageProduct] };
    // FEAT-025 P2: the online shop switch on the products page (simulated provider).
    else if (path === `${API}/gift-card-shop`)
      body = {
        enabled: true,
        version: 3,
        available: true,
        provider: 'simulated',
        simulated: true,
        shopUrl: 'https://book.example.test/shop/demo-haven',
        termsExtra: 'Niet inwisselbaar voor contant geld.',
        paynlServiceId: null,
        paynlUsesDefault: false,
        testMode: false,
      };
    else if (/\/(reservation-types)$/.test(path)) body = { items: [] };
    else {
      await route.fulfill({ status: 404, json: { error: { type: 'not_found', code: 'NOT_FOUND', message: path } } });
      return;
    }
    await route.fulfill({ json: body });
  });
  return {
    check() {
      expect(errors).toEqual([]);
    },
  };
}

/** The slide-over is shown after its entrance animation, not half transparent. */
async function settled(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
}

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

// A phone offers Today, Bookings, Messages and Reports only (register DR-142): the gift card
// screens are checked on desktop and tablet; the product owner kept DR-142 (DR-170 point 10).
for (const width of [1440, 1024, 768]) {
  test(`Gift cards ${width}: list, card, sell and products`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: width > 1000 ? 900 : 844 });
    const api = await scenario(page);
    await page.goto(`/l/${LOC}/gift-cards`);
    await expect(page.getByRole('heading', { name: 'Cadeaubonnen', level: 1 })).toBeVisible();
    await expect(page.getByText('Anna de Boer').first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await noOverflow(page);
    await page.screenshot({ path: info.outputPath(`list-${width}.png`), fullPage: true });

    await page.getByRole('button', { name: 'Cadeaubon' }).first().click();
    const panel = page.getByRole('dialog', { name: 'Bon' });
    await expect(panel.getByTestId('gc-balance')).toBeVisible();
    await noOverflow(page);
    await settled(page);
    await page.screenshot({ path: info.outputPath(`card-${width}.png`), fullPage: true });
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Bon verkopen' }).click();
    const sell = page.getByRole('dialog', { name: 'Bon verkopen' });
    await expect(sell.getByLabel('Product')).toBeVisible();
    await noOverflow(page);
    await settled(page);
    // The body scrolls and the footer stays in view: the Sell button can be clicked without scrolling the page.
    await expect(sell.getByRole('button', { name: /^Verkopen/ })).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: info.outputPath(`sell-${width}.png`), fullPage: true });
    await page.keyboard.press('Escape');

    await page.goto(`/l/${LOC}/settings/gcards`);
    await expect(page.getByRole('heading', { name: 'Cadeaubonnen & arrangementen', level: 1 })).toBeVisible();
    await expect(page.getByText('Chef’s menu met wijn')).toBeVisible();
    await expect(page.getByRole('switch', { name: 'Webshop aan' })).toHaveAttribute('aria-checked', 'true');
    // DR-174 (e): the own terms text and its preview after the generated terms.
    await expect(page.getByLabel('Aanvullende voorwaarden')).toHaveValue('Niet inwisselbaar voor contant geld.');
    await expect(page.getByTestId('gc-shop-terms').getByTestId('gc-terms-extra')).toHaveText(
      'Niet inwisselbaar voor contant geld.',
    );
    await noOverflow(page);
    await page.screenshot({ path: info.outputPath(`products-${width}.png`), fullPage: true });
    api.check();
  });
}
