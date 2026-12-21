import { expect, test, type Page } from '@playwright/test';

const ORG = '0192f0a0-0000-7000-8000-0000000000a1';
const LOC = '0192f0a0-0000-7000-8000-0000000000b1';
const BASE = `/l/${LOC}`;
const NOW = '2026-11-21T09:00:00.000Z';

async function syntheticApi(page: Page, signedIn = true, account = false) {
  let locale = 'nl';
  const unexpected: string[] = [];
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const location = {
    id: LOC,
    organisationId: ORG,
    name: 'Guestit Demo',
    slug: 'guestit-demo',
    publicSlug: 'guestit-demo',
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
    createdAt: NOW,
    updatedAt: NOW,
    archivedAt: null,
  };
  // Only the API itself: the dev server also serves source files from /src/lib/api.
  await page.route(/^https?:\/\/[^/]+\/api\//, async (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\/api/, '');
    let body: unknown;
    if (path === '/client-config') body = { errorMonitoring: { enabled: false } };
    else if (path === '/auth/locale') {
      locale = route.request().postDataJSON().locale;
      await route.fulfill({ status: 204 });
      return;
    } else if (path === '/me') {
      if (!signedIn) {
        await route.fulfill({
          status: 401,
          json: { error: { type: 'auth', code: 'UNAUTHENTICATED', message: 'Sign in' } },
        });
        return;
      }
      body = {
        user: {
          id: '0192f0a0-0000-7000-8000-0000000000d1',
          email: account ? 'mila.manager@guestit-demo.invalid' : 'demo@test.invalid',
          name: account ? 'Mila Manager' : 'Demo Manager',
          locale,
        },
        session: {
          id: '0192f0a0-0000-7000-8000-0000000000c1',
          authMethod: 'password',
          activeOrganisationId: null,
          activeLocationId: null,
          trustedDeviceId: null,
          stepUpUntil: null,
          idleExpiresAt: '2099-01-01T00:00:00.000Z',
          absoluteExpiresAt: '2099-01-02T00:00:00.000Z',
        },
        memberships: [
          {
            membershipId: '0192f0a0-0000-7000-8000-0000000000e1',
            scope: 'location',
            organisationId: ORG,
            locationId: LOC,
            role: { key: 'location_manager', name: 'Location manager' },
            permissions: ['location.read', 'reservation.read', 'report.read'],
          },
        ],
      };
    } else if (path === `/orgs/${ORG}/locations`) body = { items: [location] };
    else if (path === `/orgs/${ORG}/locations/${LOC}`) body = location;
    else if (path.endsWith('/operational-day'))
      body = {
        locationId: LOC,
        timeZone: 'Europe/Amsterdam',
        businessDate: '2026-11-21',
        weekday: 6,
        today: '2026-11-21',
        services: [],
      };
    else if (path.endsWith('/floor'))
      body = {
        locationId: LOC,
        timeZone: 'Europe/Amsterdam',
        date: '2026-11-21',
        zones: [],
        tables: [],
        combinations: [],
        blocks: [],
      };
    else if (path === '/auth/sessions' && account)
      body = {
        items: [
          {
            id: '0192f0a0-0000-7000-8000-0000000000c2',
            current: false,
            authMethod: 'password',
            lastSeenAt: '2026-11-20T08:12:00Z',
            userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) CriOS/157.0 Mobile Safari/604.1',
          },
          {
            id: '0192f0a0-0000-7000-8000-0000000000c1',
            current: true,
            authMethod: 'password',
            lastSeenAt: NOW,
            userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/157.0.0.0 Safari/537.36',
          },
          {
            id: '0192f0a0-0000-7000-8000-0000000000c3',
            current: false,
            authMethod: 'pin',
            lastSeenAt: '2026-11-18T16:03:00Z',
            userAgent: 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) Version/18.0 Mobile Safari/604.1',
          },
        ].map((session) => ({
          ...session,
          trustedDeviceId: null,
          createdAt: '2026-11-17T08:00:00.000Z',
          idleExpiresAt: '2099-01-01T00:00:00.000Z',
          absoluteExpiresAt: '2099-01-02T00:00:00.000Z',
          ip: null,
        })),
      };
    else if (/\/(reservations|unassigned|waitlist|phases|offers|tags|reservation-types|sessions)$/.test(path))
      body = { items: [] };
    else {
      unexpected.push(path);
      await route.fulfill({ status: 404, json: { error: { type: 'not_found', code: 'NOT_FOUND', message: path } } });
      return;
    }
    await route.fulfill({ json: body });
  });
  return () => {
    expect(unexpected).toEqual([]);
    expect(errors).toEqual([]);
  };
}

async function noPageOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

// FEAT-024 P1 (DR-161): the prototype's shell — flat rail, settings column, search under Help.
test('desktop: flat rail, settings column, page memory and keyboard search under Help', async ({ page }, info) => {
  const check = await syntheticApi(page);
  await page.goto(`${BASE}/floor`);
  const rail = page.getByRole('navigation', { name: 'Hoofdmenu' });
  await expect(rail.getByRole('link', { name: 'Tafels' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('navigation', { name: 'Paginamenu' })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('navigation-desktop.png'), fullPage: true });
  await rail.getByRole('button', { name: 'Beheer' }).click();
  await expect(page).toHaveURL(new RegExp(`${BASE}/settings/gtags$`));
  const pages = page.getByRole('navigation', { name: 'Paginamenu' });
  await expect(pages.getByRole('link', { name: 'Gastkenmerken' })).toHaveAttribute('aria-current', 'page');
  await pages.getByRole('link', { name: 'Gastkenmerken' }).focus();
  await page.keyboard.press('Escape');
  await expect(pages).toBeVisible();
  await expect(rail.getByRole('link', { name: 'Rapportage' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('settings-desktop.png'), fullPage: true });
  await rail.getByRole('link', { name: 'Boekingen', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${BASE}/reservations`));
  await page.getByRole('button', { name: 'Hulp' }).click();
  const search = page.getByRole('searchbox', { name: 'Zoek een pagina' });
  await search.fill('wachtlijst');
  await search.press('ArrowDown');
  await expect(page.getByRole('search').getByRole('link')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`${BASE}/waitlist$`));
  await expect(page.getByRole('searchbox', { name: 'Zoek een pagina' })).toHaveCount(0);
  await noPageOverflow(page);
  check();
});

// 744 px is an iPad mini upright, below the desktop layout's 761 px; 1024 px is a
// tablet in the adapted tablet view (FEAT-018, DR-143).
for (const [width, touch] of [
  [320, false],
  [390, false],
  [744, false],
  [1024, true],
] as const) {
  test(`compact ${width}${touch ? ' adapted tablet view' : ''}: menu selection, focus and no horizontal overflow`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 844 });
    if (touch) await page.addInitScript(() => localStorage.setItem('guestit.layoutMode', 'touch'));
    const check = await syntheticApi(page);
    await page.goto(`${BASE}/settings/gtags`);
    const toggle = page.getByRole('button', { name: 'Paginamenu' });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await noPageOverflow(page);
    await page.screenshot({ path: info.outputPath(`navigation-${width}.png`), fullPage: true });
    await toggle.click();
    await expect(page.getByRole('link', { name: 'Gastkenmerken', exact: true })).toBeInViewport();
    await noPageOverflow(page);
    await page.screenshot({ path: info.outputPath(`menu-${width}.png`), fullPage: true });
    await page.getByRole('link', { name: 'Gastkenmerken', exact: true }).focus();
    await page.keyboard.press('Escape');
    await expect(toggle).toBeFocused();
    await toggle.click();
    await page.getByRole('link', { name: 'Gastkenmerken', exact: true }).click();
    await expect(page.getByRole('main')).toBeFocused();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await page.getByRole('link', { name: 'Wachtlijst', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${BASE}/waitlist$`));
    await noPageOverflow(page);
    check();
  });
}

// FEAT-024 P1: the settings column opens over the screen in the overlay layout
// (moved here from staff-theme.spec.ts, where Bookings no longer has a page menu)
// and stands beside it on a tablet in the laptop layout.
for (const [width, touch] of [
  [744, false],
  [768, true],
  [1024, true],
] as const) {
  test(`overlay ${width}${touch ? ' adapted tablet view' : ''}: the settings column opens over the screen`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    if (touch) await page.addInitScript(() => localStorage.setItem('guestit.layoutMode', 'touch'));
    const check = await syntheticApi(page);
    await page.goto(`${BASE}/settings/gtags`);
    const toggle = page.getByRole('button', { name: 'Paginamenu' });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('.cms-panel')).toHaveCount(0);
    const before = await page.locator('main#main').boundingBox();
    await toggle.click();
    await expect(page.locator('.cms-panel')).toHaveCSS('position', 'absolute');
    const rail = (await page.locator('.cms-rail').boundingBox())!;
    expect((await page.locator('.cms-panel').boundingBox())!.x).toBe(rail.x + rail.width);
    expect((await page.locator('main#main').boundingBox())!.width).toBe(before!.width);
    await noPageOverflow(page);
    check();
  });
}

for (const width of [768, 1024]) {
  test(`tablet ${width}: the settings column stands beside the screen`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const check = await syntheticApi(page);
    await page.goto(`${BASE}/settings/gtags`);
    const panel = page.locator('.cms-panel');
    await expect(panel).toBeVisible();
    await expect(panel).toHaveCSS('position', 'static');
    const rail = (await page.locator('.cms-rail').boundingBox())!;
    expect(rail.width).toBe(96);
    const box = (await panel.boundingBox())!;
    expect(box.x).toBe(rail.x + rail.width);
    expect((await page.locator('.workspace').boundingBox())!.x).toBe(box.x + box.width);
    await noPageOverflow(page);
    check();
  });
}

for (const width of [1440, 390, 320]) {
  test(`login ${width}: CMS photo, passwordless welcome and English`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    const check = await syntheticApi(page, false);
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'Welkom bij guestit. one Book' })).toBeVisible();
    await expect(page).toHaveTitle('Inloggen · Book · guestit. one');
    const brand = page.getByRole('img', { name: 'guestit. one Book', exact: true });
    await expect(brand).toHaveCount(1);
    await expect(brand).toMatchAriaSnapshot('- img "guestit. one Book"');
    await expect(brand).toBeInViewport();
    await page.evaluate(() => document.fonts.ready);
    // guestit. one (OS-002): the original wordmark SVG on its true ratio, never lettering, with Book beside it.
    const mark = await brand.evaluate((el) => {
      const img = el.querySelector<HTMLImageElement>('[data-guestit-mark]')!;
      const product = el.querySelector('[data-guestit-module]')!;
      const w = img.getBoundingClientRect();
      const p = product.getBoundingClientRect();
      return {
        singleRow: p.left > w.right && p.top < w.bottom && p.bottom > w.top,
        visible: el.getBoundingClientRect().right <= innerWidth,
        kind: img.dataset.guestitMark,
        width: w.width,
        ratio: w.width / w.height,
        product: product.textContent,
        productWeight: Number(getComputedStyle(product).fontWeight),
      };
    });
    expect(mark.singleRow).toBe(true);
    expect(mark.visible).toBe(true);
    expect(mark.kind).toBe('wordmark');
    expect(mark.width).toBeGreaterThanOrEqual(128);
    expect(Math.abs(mark.ratio - 825 / 146)).toBeLessThan(0.1);
    expect(mark.product).toBe('Book');
    expect(mark.productWeight).toBe(700);
    // Phones show no photo on the login screen (owner 2026-11-26); wider screens keep it.
    if (width < 761) {
      await expect(page.locator('.auth-over')).toBeHidden();
    }
    const photo = await page.locator('.auth-over').evaluate((el) => getComputedStyle(el).backgroundImage);
    expect(photo).toContain('auth-photo');
    const imageUrl = /url\("?([^")]+)"?\)/.exec(photo)?.[1];
    expect(imageUrl).toBeTruthy();
    expect((await page.request.get(imageUrl!)).ok()).toBe(true);
    await noPageOverflow(page);
    await page.screenshot({ path: info.outputPath(`login-${width}.png`), fullPage: true });
    await page.getByRole('button', { name: 'English', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Welcome to guestit. one Book' })).toBeVisible();
    await expect(brand).toHaveCount(1);
    await noPageOverflow(page);
    check();
  });
}

for (const width of [1600, 768, 390, 320]) {
  test(`account ${width}: responsive dashboard, matching passwords and readable sessions`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: width >= 1180 ? 1500 : 1000 });
    const check = await syntheticApi(page, true, true);
    await page.goto(`${BASE}/account`);
    await expect(page.getByRole('heading', { name: 'Mijn account', exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Jouw profiel', exact: true })).toContainText('Mila Manager');
    await expect(
      page.getByRole('region', { name: 'Actieve sessies', exact: true }).getByRole('listitem').first(),
    ).toContainText('Deze sessie');
    await noPageOverflow(page);
    if (width >= 1180) {
      const layout = await page.locator('.account-page').boundingBox();
      expect(layout!.width).toBeGreaterThan(1100);
    }
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: info.outputPath(`account-${width}.png`), fullPage: true });
    await page.getByLabel('Nieuw wachtwoord', { exact: true }).fill('a unique password phrase');
    await page.getByLabel('Herhaal nieuw wachtwoord', { exact: true }).fill('a different password phrase');
    await expect(page.getByRole('button', { name: 'Wachtwoord wijzigen', exact: true })).toBeDisabled();
    await expect(page.getByText('De wachtwoorden komen niet overeen.')).toBeVisible();
    await page.getByLabel('Herhaal nieuw wachtwoord', { exact: true }).fill('a unique password phrase');
    await expect(page.getByRole('button', { name: 'Wachtwoord wijzigen', exact: true })).toBeEnabled();
    const sessions = page.getByRole('region', { name: 'Actieve sessies', exact: true });
    await sessions.locator('summary').first().click();
    await noPageOverflow(page);
    await page
      .getByRole('region', { name: 'Gegevens', exact: true })
      .getByRole('button', { name: 'English', exact: true })
      .click();
    await expect(page.getByLabel('New password', { exact: true })).toHaveValue('a unique password phrase');
    await expect(page).toHaveTitle('Guestit Demo · Book · guestit. one');
    await noPageOverflow(page);
    check();
  });
}
