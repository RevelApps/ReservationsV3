import { expect, test, type Page } from '@playwright/test';

// FEAT-025 handover item 12 (register DR-171 g): the gift card section of Reports on the built
// app with contract-shaped synthetic responses — not a backend or integration claim. Reports
// stay on the phone (register DR-142), so the section is checked at 390, 768 and 1440 px, with
// screenshots and no sideways scroll of the page.
const ORG = '0192f0a0-0000-7000-8000-0000000000a1';
const LOC = '0192f0a0-0000-7000-8000-0000000000b1';
const API = `/orgs/${ORG}/locations/${LOC}`;

const occupancy = { plannedSeatHours: 120, availableSeatHours: 400, rate: 0.3 };
const summary = (from: string, to: string) => ({
  locationId: LOC,
  from,
  to,
  figures: {
    booked: 40,
    arrived: 30,
    guests: 84,
    noShows: { count: 2, of: 36, rate: 0.0556 },
    cancellations: { count: 4, of: 40, rate: 0.1 },
    averagePartySize: 2.8,
    stay: { minutes: 95, source: 'measured', measuredVisits: 28 },
    occupancy,
    turns: { value: 1.75, services: 7 },
    repeat: { count: 3, of: 12, rate: 0.25 },
    withoutTable: 1,
  },
  guestsPerWeekday: [10, 4, 6, 8, 20, 30, 6],
  arrivals: [{ time: '19:00', guests: 84 }],
  sources: [{ source: 'widget', reservations: 30, guests: 84 }],
  days: [],
  noShowGuests: 5,
});

function months(to: string) {
  const [y, m] = to.split('-').map(Number) as [number, number];
  const list = [];
  let open = 180000;
  for (let back = 11; back >= 0; back -= 1) {
    const index = y * 12 + (m - 1) - back;
    const month = `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
    const sold = 25000 + ((index * 7919) % 9) * 5000;
    const redeemed = 18000 + ((index * 104729) % 7) * 4000;
    const expired = back % 5 === 0 ? 7500 : 0;
    open += sold - redeemed - expired;
    list.push({
      month,
      soldCents: sold,
      redeemedCents: redeemed,
      reversedCents: back === 0 ? 2500 : 0,
      expiredCents: expired,
      cancelledCents: 0,
      outstandingCents: open,
    });
  }
  return list;
}

const giftCards = (from: string, to: string) => {
  const series = months(to);
  const outstanding = series.at(-1)!.outstandingCents;
  return {
    locationId: LOC,
    from,
    to,
    currency: 'EUR',
    period: {
      soldGiftCards: { count: 14, cents: 52500 },
      soldPackages: { count: 3, cents: 53700 },
      redeemedCents: 61250,
      reversedCents: 2500,
      expiredCents: 7500,
      cancelledCents: 5000,
    },
    liability: {
      asOf: to,
      issuedCents: outstanding + 412000 - 9000 + 38000 + 12000,
      redeemedCents: 412000,
      reversedCents: 9000,
      expiredCents: 38000,
      cancelledCents: 12000,
      outstandingCents: outstanding,
    },
    products: [
      {
        productId: '0192f0a0-0000-7000-8000-00000000d001',
        name: 'Cadeaubon',
        kind: 'gift_card',
        shared: false,
        sold: { count: 11, cents: 40000 },
        redeemedCents: 38750,
        expiredCents: 7500,
        outstandingCents: 121500,
      },
      {
        productId: '0192f0a0-0000-7000-8000-00000000d002',
        name: 'Chef’s menu met wijn voor twee personen',
        kind: 'package',
        shared: false,
        sold: { count: 3, cents: 53700 },
        redeemedCents: 17900,
        expiredCents: 0,
        outstandingCents: 35800,
      },
      {
        productId: '0192f0a0-0000-7000-8000-00000000d003',
        name: 'Groepsbon',
        kind: 'gift_card',
        shared: true,
        sold: { count: 3, cents: 12500 },
        redeemedCents: 2100,
        expiredCents: 0,
        outstandingCents: outstanding - 121500 - 35800,
      },
    ],
    months: series,
    packages: { booked: 4, redeemed: 2 },
    locations: [],
  };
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
    const url = new URL(route.request().url());
    const path = url.pathname.replace(/^\/api/, '');
    const from = url.searchParams.get('from') ?? '2026-12-05';
    const to = url.searchParams.get('to') ?? '2026-12-11';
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
            permissions: ['location.read', 'reservation.read', 'report.read', 'giftcard.read'],
          },
        ],
      };
    else if (path === `/orgs/${ORG}/locations`) body = { items: [location] };
    else if (path === API) body = location;
    else if (path === `${API}/reports/summary`) body = summary(from, to);
    else if (path === `${API}/reports/gift-cards`) body = giftCards(from, to);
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

for (const width of [390, 768, 1440]) {
  test(`Reports ${width}: the gift card section`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: width > 1000 ? 900 : 844 });
    const api = await scenario(page);
    await page.goto(`/l/${LOC}/reports`);
    const heading = page.getByRole('heading', { name: 'Cadeaubonnen en arrangementen', level: 2 });
    await expect(heading).toBeVisible();
    const section = page.locator('section', { has: heading });
    await expect(section.getByRole('table', { name: 'Openstaande verplichting' })).toBeVisible();
    await expect(section.getByRole('note')).toContainText('Btw wordt hier niet berekend');
    await page.evaluate(() => document.fonts.ready);
    // No sideways scroll of the page; wide tables scroll inside their own frame.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const box = await section.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    // The page scrolls inside its own frame: a tall window shows the whole section in one picture.
    await page.setViewportSize({ width, height: 4200 });
    await section.scrollIntoViewIfNeeded();
    await section.screenshot({ path: info.outputPath(`gift-card-report-${width}.png`) });
    api.check();
  });
}
