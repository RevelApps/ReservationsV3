import { expect, test, type Page } from '@playwright/test';
import { ATTACHMENT_LIMITS, ReservationResult } from '@guestit/contracts';
import {
  DATE,
  floor,
  operationalDay,
  reservation,
  waitlistEntry,
  K2,
  S1,
  ZONE_SERRE,
} from '../src/test/reservation-fixtures';

// Built React app + contract-shaped synthetic responses, not a backend/integration claim.
const ORG = '0192f0a0-0000-7000-8000-0000000000a1';
const LOC = '0192f0a0-0000-7000-8000-0000000000b1';
const BASE = `/l/${LOC}`;
const API = `/orgs/${ORG}/locations/${LOC}`;
const DAY = `${BASE}/reservations?date=${DATE}`;
// The day opens as the time matrix (register DR-116); the list checks ask for the list.
const LIST = `${DAY}&view=list`;
const named = (name: string) => ({ name, phone: '+31612345678', email: 'demo@example.invalid' });

async function scenario(
  page: Page,
  state: 'ready' | 'empty' | 'loading' | 'error' = 'ready',
  extraPermissions: string[] = [],
) {
  let rows =
    state === 'empty'
      ? []
      : [
          reservation(1, {
            time: '18:00',
            partySize: 4,
            guest: named('Familie Jansen'),
            occasion: 'Verjaardag',
            note: 'Graag een rustige tafel.',
          }),
          reservation(2, { time: '18:30', seatId: K2, guest: named('Noor de Vries'), visitStatus: 'arrived' }),
          reservation(3, {
            time: '19:00',
            seatId: S1,
            zoneId: ZONE_SERRE,
            guest: named('Sam Vermeer'),
            visitStatus: 'seated',
          }),
          reservation(4, { time: '19:15', seatId: null, guest: named('Alex Peters'), bookingStatus: 'request' }),
          reservation(5, { time: '19:30', guest: named('Robin Bakker'), bookingStatus: 'no_show' }),
          reservation(6, { time: '20:00', guest: named('Jamie Vos'), bookingStatus: 'cancelled' }),
          reservation(8, { time: '17:00', guest: named('Kim Smit'), visitStatus: 'done' }),
        ];
  let releaseRead = () => {};
  const readGate = new Promise<void>((resolve) => {
    releaseRead = resolve;
  });
  let releaseWrite = () => {};
  let writeGate: Promise<void> | undefined;
  let rejectWrite = false;
  const writes: { method: string; body: Record<string, unknown> }[] = [];
  const errors: string[] = [];
  const unexpected: string[] = [];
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
  // Only the API itself: the dev server also serves source files from /src/lib/api.
  await page.route(/^https?:\/\/[^/]+\/api\//, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^\/api/, '');
    let body: unknown;
    if (path === '/client-config') body = { errorMonitoring: { enabled: false } };
    else if (path === '/me')
      body = {
        user: {
          id: '0192f0a0-0000-7000-8000-0000000000d1',
          email: 'mila@example.invalid',
          name: 'Mila Manager',
          locale: 'nl',
        },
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
              'reservation.create',
              'reservation.modify',
              'reservation.service',
              'report.read',
              ...extraPermissions,
            ],
          },
        ],
      };
    else if (path === `/orgs/${ORG}/locations`) body = { items: [location] };
    else if (path === API) body = location;
    else if (path.endsWith('/operational-day')) body = operationalDay();
    else if (path.endsWith('/floor')) body = floor();
    else if (path === `${API}/reservations` && req.method() === 'GET') {
      if (state === 'loading') await readGate;
      if (state === 'error') {
        await route.fulfill({
          status: 503,
          json: { error: { type: 'server', code: 'UNAVAILABLE', message: 'Unavailable' } },
        });
        return;
      }
      body = { items: url.searchParams.has('unassigned') ? rows.filter((r) => !r.seatId) : rows };
    } else if (path.includes('/reservations') && ['POST', 'PATCH'].includes(req.method())) {
      const payload = req.postDataJSON();
      writes.push({ method: req.method(), body: payload });
      if (writeGate) await writeGate;
      if (rejectWrite) {
        await route.fulfill({
          status: 409,
          json: { error: { type: 'conflict', code: 'STALE_VERSION', message: 'Changed' } },
        });
        return;
      }
      const changed =
        req.method() === 'PATCH'
          ? { ...rows[0]!, ...payload.patch, version: rows[0]!.version + 1 }
          : reservation(7, { guest: { email: null, phone: null, ...payload.guest }, time: payload.time });
      rows = req.method() === 'PATCH' ? [changed, ...rows.slice(1)] : [...rows, changed];
      body = ReservationResult.parse({ reservation: changed, overridden: [] });
    } else if (path.endsWith('/waitlist'))
      body = { items: [waitlistEntry(41, { name: 'Tessa Meijer', priority: 'high' })] };
    else if (path.endsWith('/attachments')) body = { items: [], limits: ATTACHMENT_LIMITS, locationBytes: 0 };
    else if (/\/(phases|offers|tags|reservation-types)$/.test(path)) body = { items: [] };
    else {
      unexpected.push(`${req.method()} ${path}`);
      await route.fulfill({ status: 404, json: { error: { type: 'not_found', code: 'NOT_FOUND', message: path } } });
      return;
    }
    await route.fulfill({ json: body });
  });
  return {
    writes,
    releaseRead,
    holdWrite() {
      writeGate = new Promise<void>((resolve) => {
        releaseWrite = resolve;
      });
    },
    releaseWrite() {
      releaseWrite();
    },
    rejectWrite() {
      rejectWrite = true;
    },
    check() {
      expect(errors).toEqual([]);
      expect(unexpected).toEqual([]);
    },
  };
}

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

for (const width of [1600, 1024, 768, 390, 320]) {
  test(`Staff theme ${width}: day, selection, detail, focus and usable primary action`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: width > 1000 ? 1000 : 844 });
    const api = await scenario(page);
    await page.goto(LIST);
    await expect(page.getByRole('table', { name: 'Reserveringen' })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    // guestit. one (OS-002): graphite chrome #0E1118, action blue #295FE3 (also the focus ring); disabled #ECECE6 stays.
    await expect(page.locator('.cms-topbar')).toHaveCSS('background-color', 'rgb(14, 17, 24)');
    const brand = page.getByRole('img', { name: 'guestit. one Book', exact: true });
    await expect(brand).toBeInViewport();
    await noOverflow(page);
    await page.screenshot({ path: info.outputPath(`day-${width}.png`), fullPage: true });
    const guest = page.getByRole('button', { name: 'Familie Jansen', exact: true });
    await guest.focus();
    await expect(guest).toHaveCSS('outline-color', 'rgb(41, 95, 227)');
    await page.keyboard.press('Enter');
    await expect(page.locator('.edcard h2')).toHaveText('Familie Jansen');
    const save = page.getByRole('button', { name: 'Wijzigingen opslaan', exact: true });
    await expect(save).toBeDisabled();
    await expect(save).toHaveCSS('background-color', 'rgb(236, 236, 230)');
    await noOverflow(page);
    await page.screenshot({ path: info.outputPath(`detail-${width}.png`), fullPage: true });
    await page.getByLabel('Gelegenheid', { exact: true }).fill('Jubileum');
    await expect(page.getByLabel('Gelegenheid', { exact: true })).toHaveCSS('outline-style', 'solid');
    await expect(page.getByLabel('Gelegenheid', { exact: true })).toHaveCSS('outline-color', 'rgb(41, 95, 227)');
    await expect(save).toBeEnabled();
    await expect(save).toHaveCSS('background-color', 'rgb(41, 95, 227)');
    api.holdWrite();
    await save.click();
    await expect(save).toHaveAttribute('aria-busy', 'true');
    await expect(save).toHaveCSS('background-color', 'rgb(231, 237, 246)');
    api.releaseWrite();
    await expect(page.getByText('Wijzigingen opgeslagen.', { exact: true })).toBeVisible();
    expect(api.writes).toEqual([{ method: 'PATCH', body: { version: 1, patch: { occasion: 'Jubileum' } } }]);
    api.check();
  });
}

test('other views, new reservation and rejected save retain their controls', async ({ page }, info) => {
  const api = await scenario(page);
  await page.goto(`${DAY}&view=matrix`);
  await expect(page.locator('.mx-blk').first()).toBeVisible();
  await expect(page.locator('.mx-blk.done')).toHaveCSS('background-color', 'rgb(240, 238, 236)');
  await expect(page.locator('.mx-legend .lg.bev')).toHaveCSS('background-color', 'rgb(237, 247, 240)');
  await expect(page.locator('.mx-legend .lg.arr')).toHaveCSS('background-color', 'rgb(237, 244, 251)');
  await page.locator('.mx-blk').first().focus();
  await expect(page.locator('.mx-blk').first()).toHaveCSS('outline-color', 'rgb(41, 95, 227)');
  await page.keyboard.press('Enter');
  // The reservation opens as a slide-over and takes the focus (DR-116); the block keeps the selection marker.
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.locator('.mx-blk.sel')).toHaveCSS('outline-color', 'rgb(181, 69, 62)');
  await page.keyboard.press('Escape');
  await page.screenshot({ path: info.outputPath('matrix.png'), fullPage: true });
  await page.goto(`${DAY}&mode=service`);
  await expect(page.getByRole('button', { name: 'Diner · 17:00–22:00' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('service.png'), fullPage: true });
  await page.goto(`${BASE}/floor?date=${DATE}`);
  await expect(page.locator('.ftile').first()).toBeVisible();
  await page.screenshot({ path: info.outputPath('floor.png'), fullPage: true });
  await page.goto(`${BASE}/assign`);
  await expect(page.getByRole('button', { name: 'Alex Peters', exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('unassigned.png'), fullPage: true });
  await page.goto(`${BASE}/waitlist?date=${DATE}`);
  await expect(page.getByRole('button', { name: 'Tessa Meijer' })).toBeVisible();
  await expect(page.getByText('Wachtend', { exact: true })).toHaveCSS('color', 'rgb(121, 82, 21)');
  await page.screenshot({ path: info.outputPath('waitlist.png'), fullPage: true });
  await page.goto(`${DAY}&r=new`);
  await expect(page.locator('.edcard h2')).toBeVisible();
  await page.getByLabel(/^Naam/).fill('Nieuwe gast');
  await page.getByRole('button', { name: 'Opslaan als reservering' }).click();
  await expect(page.getByText('Reservering opgeslagen.', { exact: true })).toBeVisible();
  expect(api.writes[0]?.method).toBe('POST');
  expect(api.writes[0]?.body).toMatchObject({ guest: { name: 'Nieuwe gast' } });
  await page.goto(`${DAY}&r=${reservation(1).id}`);
  await page.getByLabel('Gelegenheid', { exact: true }).fill('Behoud dit');
  api.rejectWrite();
  await page.getByRole('button', { name: 'Wijzigingen opslaan', exact: true }).click();
  await expect(page.locator('.edcard [role="alert"]')).toBeVisible();
  await expect(page.getByLabel('Gelegenheid', { exact: true })).toHaveValue('Behoud dit');
  await page.screenshot({ path: info.outputPath('save-error.png'), fullPage: true });
  api.check();
});

for (const state of ['empty', 'loading', 'error'] as const) {
  test(`${state}: distinct state, readable message and no overflow`, async ({ page }, info) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const api = await scenario(page, state);
    await page.goto(LIST);
    if (state === 'loading')
      await expect(page.getByRole('status').filter({ has: page.locator('.spinner') })).toBeVisible();
    else if (state === 'error') await expect(page.locator('main .state[role="alert"]')).toBeVisible();
    else await expect(page.locator('.card.state')).toBeVisible();
    await noOverflow(page);
    await page.screenshot({ path: info.outputPath(`${state}.png`), fullPage: true });
    api.releaseRead();
    api.check();
  });
}

test('semantic text/mark pairs maintain contrast on light and dark surfaces', async ({ page }) => {
  const api = await scenario(page);
  await page.goto(DAY);
  await expect(page.locator('.cms-shell')).toBeVisible();
  const pairs = await page.locator('.cms-shell').evaluate((el) => {
    const css = getComputedStyle(el);
    const lum = (token: string) => {
      const raw = css.getPropertyValue(`--${token}`).trim().slice(1);
      const hex = raw.length === 3 ? [...raw].map((c) => c + c).join('') : raw;
      const rgb = [0, 2, 4]
        .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return rgb[0]! * 0.2126 + rgb[1]! * 0.7152 + rgb[2]! * 0.0722;
    };
    const pairs = [
      ['navigation-text', 'navigation-bg', 4.5],
      ['navigation-muted', 'navigation-selected', 4.5],
      ['text-primary', 'selection-bg', 4.5],
      ['text-secondary', 'workspace-bg', 4.5],
      ['action-text', 'action-bg', 4.5],
      ['disabled-text', 'disabled-bg', 4.5],
      ['loading-text', 'loading-bg', 4.5],
      ['selection-marker', 'selection-bg', 3],
      ['focus-ring', 'panel-bg', 3],
      ['focus-on-dark', 'navigation-bg', 3],
      ...['positive', 'info', 'warning', 'danger', 'neutral'].map((s) => [`status-${s}-text`, `status-${s}-bg`, 4.5]),
    ] as [string, string, number][];
    return pairs.map(([fg, bg, minimum]) => {
      const a = lum(fg),
        b = lum(bg);
      return { fg, bg, minimum, ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) };
    });
  });
  for (const pair of pairs) expect(pair.ratio, `${pair.fg} / ${pair.bg}`).toBeGreaterThanOrEqual(pair.minimum);
  api.check();
});

// FEAT-011: the workspace is responsive. Nothing on the page sticks out sideways
// except inside the intentional scroll areas (time matrix, zone filter).
async function nothingSticksOut(page: Page) {
  const out = await page.evaluate(() => {
    const vw = innerWidth;
    // The header of a stacked table is visually hidden (clipped) but kept for screen readers.
    const scrollArea = '.mx-wrap, .zoneseg, .bars, .reporttable, .hqweek, .tbl.rowcards thead';
    return [...document.querySelectorAll('body *')]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height || el.closest(scrollArea) || el.closest('[aria-hidden="true"]')) return false;
        return r.right > vw + 1 || r.left < -1;
      })
      .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]}`)
      .slice(0, 5);
  });
  expect(out).toEqual([]);
}

for (const width of [320, 390]) {
  test(`responsive ${width}: list rows become labelled cards, the menu bar fits`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 844 });
    const api = await scenario(page);
    await page.goto(LIST);
    const table = page.getByRole('table', { name: 'Reserveringen' });
    await expect(table).toBeVisible();
    await expect(table.locator('thead')).toHaveCSS('position', 'absolute');
    const row = table.getByRole('row').filter({ hasText: 'Familie Jansen' });
    await expect(row).toHaveCSS('display', 'grid');
    await expect(row.getByRole('cell').first()).toHaveAttribute('data-label', 'Tijd');
    const guest = row.getByRole('cell').nth(1);
    await expect(guest).toHaveAttribute('data-label', 'Gast');
    // The visible label is not part of the cell's accessible name (the column header is).
    await expect(guest).not.toHaveAccessibleName(/^Gast/);
    await expect(guest.getByRole('button', { name: 'Familie Jansen', exact: true })).toBeInViewport();
    const quick = row.getByRole('cell').last();
    await quick.scrollIntoViewIfNeeded();
    await expect(quick.getByRole('button').first()).toBeInViewport();
    // A row without quick actions shows no empty quick-actions label.
    const done = table.getByRole('row').filter({ hasText: 'Kim Smit' });
    await expect(done.locator('.col-qa')).toBeHidden();
    for (const module of await page.locator('.cms-rail .cms-module').all()) await expect(module).toBeInViewport();
    await nothingSticksOut(page);
    await noOverflow(page);
    await page.screenshot({ path: info.outputPath(`responsive-list-${width}.png`), fullPage: true });
    await page.goto(`${BASE}/waitlist?date=${DATE}`);
    await expect(page.getByText('Tessa Meijer')).toBeVisible();
    await nothingSticksOut(page);
    await noOverflow(page);
    api.check();
  });
}

/** The adapted tablet view of FEAT-018, chosen on this device before the page loads. */
async function touchLayout(page: Page) {
  await page.addInitScript(() => localStorage.setItem('guestit.layoutMode', 'touch'));
}

// FEAT-018 (register DR-143): from 761 px the page menu stays beside the screen,
// as on a laptop; below that, and in the adapted tablet view, it opens over it.
for (const [width, touch] of [
  [744, false],
  [768, true],
  [1024, true],
] as const) {
  test(`responsive ${width}${touch ? ' adapted tablet view' : ''}: Bookings has no page menu`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    if (touch) await touchLayout(page);
    const api = await scenario(page);
    await page.goto(LIST);
    await expect(page.getByRole('table', { name: 'Reserveringen' })).toBeVisible();
    // FEAT-024 P1 (DR-161): Bookings has no page menu, as in the prototype; the
    // overlay menu of Settings is checked in cms-navigation.spec.ts.
    await expect(page.getByRole('button', { name: 'Paginamenu' })).toHaveCount(0);
    await expect(page.locator('.cms-panel')).toHaveCount(0);
    await nothingSticksOut(page);
    await noOverflow(page);
    api.check();
  });
}

for (const width of [768, 1024]) {
  test(`responsive ${width}: a tablet shows the laptop's rail beside the screen`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const api = await scenario(page);
    await page.goto(LIST);
    await expect(page.getByRole('table', { name: 'Reserveringen' })).toBeVisible();
    // FEAT-024 P1: the prototype's 96 px rail; the screen starts right after it (no page menu on Bookings).
    const rail = (await page.locator('.cms-rail').boundingBox())!;
    expect(rail.width).toBe(96);
    expect((await page.locator('.workspace').boundingBox())!.x).toBe(rail.x + rail.width);
    await expect(page.locator('.cms-panel')).toHaveCount(0);
    await nothingSticksOut(page);
    await noOverflow(page);
    api.check();
  });
}

// FEAT-011 on iPads (register DR-122): Safari's visible area on an iPad mini, 10.2", 11" and 13".
// These run on the built app: the order of the stylesheets there decided which tablet rule won.
for (const [width, height] of [
  [744, 1026],
  [810, 989],
  [834, 1103],
  [1032, 1269],
  [1133, 643],
  [1180, 713],
] as const) {
  for (const touch of [false, true]) {
    test(`iPad ${width}x${height}${touch ? ' adapted tablet view' : ''}: list, view switch, date, shell and reservation panel`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      if (touch) await touchLayout(page);
      const api = await scenario(page);
      await page.goto(LIST);
      const table = page.getByRole('table', { name: 'Reserveringen' });
      await expect(table.getByText('Familie Jansen')).toBeVisible();
      await page.evaluate(() => document.fonts.ready);

      // Every column header stands above its own column, and the list fills its card.
      const layout = await table.evaluate((el: HTMLTableElement) => {
        const left = (cells: HTMLCollectionOf<HTMLTableCellElement>) =>
          [...cells].filter((c) => c.getClientRects().length).map((c) => Math.round(c.getBoundingClientRect().left));
        return {
          head: left(el.tHead!.rows[0]!.cells),
          row: left(el.tBodies[0]!.rows[0]!.cells),
          gap: el.parentElement!.clientWidth - el.tHead!.rows[0]!.getBoundingClientRect().width,
        };
      });
      // A list narrower than 561 px shows cards (FEAT-018). FEAT-024 P1: without a page menu
      // beside Bookings the list is wider, so the rule is checked against the list's own width.
      const cards = await table.evaluate((el) => ({
        on: getComputedStyle(el.tHead!).position === 'absolute',
        narrow: el.parentElement!.clientWidth < 561,
        gap: el.parentElement!.clientWidth - el.getBoundingClientRect().width,
      }));
      expect(cards.on).toBe(cards.narrow);
      if (cards.on) expect(Math.abs(cards.gap)).toBeLessThanOrEqual(1);
      else {
        expect(layout.head).toEqual(layout.row);
        expect(Math.abs(layout.gap)).toBeLessThanOrEqual(1);
      }

      // The date is whole and stands in the middle of its box.
      const date = await page.locator('.datebox').evaluate((el) => {
        const box = el.getBoundingClientRect();
        const text = el.querySelector('time')!.getBoundingClientRect();
        return {
          cut: el.scrollWidth - el.clientWidth,
          off: Math.abs((box.top + box.bottom - text.top - text.bottom) / 2),
          lines: el.querySelector('time')!.getClientRects().length,
        };
      });
      expect(date.cut).toBeLessThanOrEqual(0);
      expect(date.off).toBeLessThanOrEqual(1.5);
      expect(date.lines).toBe(1);

      // FEAT-019 item 1: the language is chosen in the user menu, so the top bar keeps the whole location name.
      const bar = page.locator('.cms-topbar');
      await expect(bar.getByRole('group', { name: 'Taal' })).toHaveCount(0);
      const cut = await bar.locator('.cms-location .nm').evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(cut).toBeLessThanOrEqual(0);

      // The shell keeps the screen's height, and the Staff colours survive the build.
      const rail = (await page.locator('.cms-rail').boundingBox())!;
      expect(Math.round(rail.y + rail.height)).toBe(height);
      // The laptop rail is 96 px wide as in the prototype (FEAT-024 P1); the overlay layout's 104 px (DR-124).
      // Every label fits.
      expect(rail.width).toBe(touch || width <= 760 ? 104 : 96);
      for (const label of await page.locator('.cms-module').all())
        expect(await label.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      // No breadcrumb bar outside Settings (FEAT-024 P1).
      await expect(page.locator('.cms-page-context')).toHaveCount(0);

      // List and time matrix are one tap apart.
      const views = page.getByRole('group', { name: 'Lijst of tijdmatrix' });
      await views.getByRole('button', { name: 'Tijdmatrix' }).click();
      await expect(page.locator('.mx-blk').first()).toBeVisible();
      await views.getByRole('button', { name: 'Lijst' }).click();
      await expect(table).toBeVisible();
      await page.screenshot({ path: info.outputPath(`ipad-${width}.png`) });

      // The reservation panel shows every field whole.
      await page.getByRole('button', { name: 'Familie Jansen', exact: true }).click();
      const panel = page.locator('.slideover');
      await expect(panel.locator('.edcard h2')).toHaveText('Familie Jansen');
      const laptop = Math.min(600, Math.max(400, width * 0.38));
      expect(Math.round((await panel.boundingBox())!.width)).toBe(
        width <= 820 ? width : touch ? 560 : Math.round(laptop),
      );
      const body = await panel.locator('.pbody').evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(body).toBeLessThanOrEqual(0);
      if (touch) {
        // The adapted view: every visible control in the panel and the shell is at least 44 px tall.
        const small = await page.evaluate(() =>
          [
            ...document.querySelectorAll<HTMLElement>(
              '.cms-shell button, .cms-shell input:not([type=checkbox]):not([type=radio]), .cms-shell select',
            ),
          ]
            .filter((el) => el.getClientRects().length && !el.closest('.mx-blk') && !el.classList.contains('mx-blk'))
            .map((el) => ({ el: el.className || el.tagName, h: el.getBoundingClientRect().height }))
            .filter((c) => c.h < 43.5),
        );
        expect(small).toEqual([]);
      }
      await nothingSticksOut(page);
      await noOverflow(page);
      api.check();
    });
  }
}

for (const width of [320, 390]) {
  test(`phone ${width}: list and time matrix are one tap apart`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const api = await scenario(page);
    // The day opens as the list on a phone (register DR-130).
    await page.goto(DAY);
    const table = page.getByRole('table', { name: 'Reserveringen' });
    const views = page.getByRole('group', { name: 'Lijst of tijdmatrix' });
    await expect(table).toBeVisible();
    await expect(page.locator('.mx-blk')).toHaveCount(0);
    await views.getByRole('button', { name: 'Tijdmatrix' }).click();
    await expect(page.locator('.mx-blk').first()).toBeVisible();
    await expect(page).toHaveURL(/view=matrix/);
    await page.reload();
    await expect(page.locator('.mx-blk').first()).toBeVisible();
    await views.getByRole('button', { name: 'Lijst' }).click();
    await expect(table).toBeVisible();
    await nothingSticksOut(page);
    await noOverflow(page);
    api.check();
  });
}

for (const [width, height, touch, list] of [
  [844, 390, true, true],
  [744, 1133, true, false],
  [1133, 744, true, false],
  [1440, 900, false, false],
] as const) {
  test.describe(`first view at ${width} × ${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch });
    test(`the day opens as the ${list ? 'list' : 'time matrix'}`, async ({ page }) => {
      const api = await scenario(page);
      await page.goto(DAY);
      await expect(
        list ? page.getByRole('table', { name: 'Reserveringen' }) : page.locator('.mx-blk').first(),
      ).toBeVisible();
      await expect(page.locator('.mx-blk').first()).toBeVisible({ visible: !list });
      api.check();
    });
  });
}

// Phone: compact reservation cards, the day header in four lines, the red line under the module (register DR-129).
for (const width of [320, 390, 430, 640]) {
  test(`phone ${width}: compact cards and a compact day header`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 844 });
    const api = await scenario(page);
    await page.goto(LIST);
    const row = page
      .getByRole('table', { name: 'Reserveringen' })
      .getByRole('row')
      .filter({ hasText: 'Familie Jansen' });
    await expect(row).toBeVisible();
    expect((await row.boundingBox())!.height).toBeLessThan(160);
    // Time, name and status share the first line.
    const top = async (selector: string) => (await row.locator(selector).boundingBox())!.y;
    expect(Math.abs((await top('.c-time')) - (await top('.c-status')))).toBeLessThan(8);
    expect(Math.abs((await top('.c-time')) - (await top('.c-guest')))).toBeLessThan(8);
    const head = page.locator('.dayhead-bar');
    expect((await head.boundingBox())!.height).toBeLessThan(220);
    // OS-002 § 8.2: search, full screen and the filters sit behind Meer opties.
    for (const name of ['Vorige dag', 'Volgende dag', 'Lijst'])
      await expect(head.getByRole('button', { name, exact: true })).toBeInViewport();
    const more = head.getByRole('button', { name: /^Meer opties/ });
    await expect(more).toBeInViewport();
    const title = await page.locator('#day-title').evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(title).toBeLessThanOrEqual(0);
    const date = await head.locator('.datebox').evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(date).toBeLessThanOrEqual(0);
    await nothingSticksOut(page);
    await noOverflow(page);
    await more.click();
    await expect(page.locator('#res-filters')).toBeVisible();
    await nothingSticksOut(page);
    await page
      .locator('#res-filters')
      .getByRole('button', { name: /gast of tafel/i })
      .click();
    await expect(page.getByRole('searchbox')).toBeInViewport();
    await nothingSticksOut(page);
    if (width <= 560) {
      const line = await page.locator('.cms-module[aria-current]').evaluate((el) => {
        const s = getComputedStyle(el, '::before');
        return { bottom: s.bottom, height: s.height, width: parseFloat(s.width) };
      });
      expect(line).toMatchObject({ bottom: '0px', height: '3px' });
      expect(line.width).toBeGreaterThan(20);
    }
    await page.screenshot({ path: info.outputPath(`phone-compact-${width}.png`) });
    api.check();
  });
}

test('desktop 1440: the user menu offers the four languages, each in its own language (FEAT-019)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const api = await scenario(page);
  await page.goto(LIST);
  await page.getByRole('button', { name: 'Gebruikersmenu', exact: true }).click();
  const items = page.getByRole('menuitemradio');
  await expect(items).toHaveText(['Nederlands', 'English', 'Deutsch', 'Français']);
  await expect(page.getByRole('menuitemradio', { name: 'Nederlands' })).toHaveAttribute('aria-checked', 'true');
  api.check();
});

// Touch scrolling on a tablet (register DR-125): a swipe that starts on a card scrolls.
test.describe('touch scrolling', () => {
  test.use({ hasTouch: true, viewport: { width: 820, height: 640 } });
  const swipeUp = async (page: Page, target: string) => {
    const box = (await page.locator(target).first().boundingBox())!;
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.synthesizeScrollGesture', {
      x: Math.round(box.x + box.width / 2),
      y: Math.round(box.y + Math.min(box.height, 160) / 2),
      yDistance: -2000,
      gestureSourceType: 'touch',
      speed: 4000,
    });
  };

  const zonesScenario = async (page: Page) => {
    const at = '2026-09-20T10:00:00Z';
    const common = { locationId: LOC, onlineBookable: true, priority: 1, archived: false, version: 1 };
    const stamps = { createdAt: at, updatedAt: at, archivedAt: null };
    const zones = [
      {
        ...common,
        ...stamps,
        id: ZONE_SERRE,
        name: 'Serre',
        overbookPct: 0,
        bookingMode: 'instant' as const,
        sortOrder: 1,
      },
      { ...common, ...stamps, id: ORG, name: 'Terras', overbookPct: 0, bookingMode: 'instant' as const, sortOrder: 2 },
    ];
    const tables = Array.from({ length: 12 }, (_, i) => ({
      ...common,
      ...stamps,
      id: `0192f0a0-0000-7000-8000-0000000007${String(i).padStart(2, '0')}`,
      zoneId: i < 8 ? ZONE_SERRE : ORG,
      label: i < 8 ? `S${i + 1}` : `T${i - 7}`,
      seats: 4,
      minParty: 2,
      shape: 'square',
      excluded: false,
      attributes: [],
      sortOrder: i,
    }));
    const api = await scenario(page, 'ready', ['settings.modify']);
    await page.route(`**/api${API}/zones`, (route) => route.fulfill({ json: { items: zones } }));
    await page.route(`**/api${API}/tables`, (route) => route.fulfill({ json: { items: tables } }));
    // The screen reads the table combinations too (FEAT-024); without them it shows "not found".
    await page.route(`**/api${API}/table-combinations`, (route) => route.fulfill({ json: { items: [] } }));
    return api;
  };

  test('the list of a day reaches its last row', async ({ page }) => {
    // FEAT-024 P1: without the page menu beside it the list shows rows, not cards, and fits 640 px (the phone layout starts at 500 px high);
    // a lower window keeps it scrolling.
    await page.setViewportSize({ width: 820, height: 560 });
    const api = await scenario(page);
    await page.goto(LIST);
    const last = page.getByRole('table', { name: 'Reserveringen' }).getByRole('row').last();
    await expect(last).toBeAttached();
    await expect(last).not.toBeInViewport({ ratio: 1 });
    await swipeUp(page, '.planbody > .listscroll');
    await expect(last).toBeInViewport({ ratio: 1 });
    api.check();
  });

  test('a settings table scrolls the page, also on a landscape tablet', async ({ page }) => {
    await zonesScenario(page);
    for (const viewport of [
      { width: 820, height: 420 },
      { width: 1133, height: 420 },
    ]) {
      await page.setViewportSize(viewport);
      await page.goto(`${BASE}/settings/zones`);
      const main = page.locator('.work-main');
      await expect(page.locator('.modegrid > .card')).toBeVisible();
      expect(await main.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(20);
      await swipeUp(page, '.modegrid > .card');
      await expect.poll(() => main.evaluate((el) => el.scrollTop)).toBeGreaterThan(20);
    }
  });

  // Register DR-126: a tap anywhere on a zone heading folds its tables; its own buttons keep working.
  for (const width of [390, 820, 1133]) {
    test(`zone headings fold at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 700 });
      await zonesScenario(page);
      await page.goto(`${BASE}/settings/zones`);
      const toggle = page.getByRole('button', { name: 'Serre', exact: true });
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      const row = (await page.locator('.grouprow').first().boundingBox())!;
      expect(row.height).toBeGreaterThanOrEqual(38);
      // The middle of the row, far from the title.
      await page.touchscreen.tap(row.x + row.width / 2, row.y + row.height / 2);
      await expect(page.getByRole('button', { name: 'S1', exact: true })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'T1', exact: true })).toBeVisible();
      await toggle.tap();
      await expect(page.getByRole('button', { name: 'S1', exact: true })).toBeVisible();
      // The chevron stands right after the title.
      const gap = await toggle.evaluate((el) => {
        const text = document.createRange();
        text.selectNodeContents(el.firstChild!);
        return el.querySelector('svg')!.getBoundingClientRect().left - text.getBoundingClientRect().right;
      });
      expect(gap).toBeGreaterThanOrEqual(0);
      expect(gap).toBeLessThanOrEqual(12);
      await page.getByRole('button', { name: 'Zone Serre wijzigen' }).tap();
      await expect(page.locator('.slideover')).toBeVisible();
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    });
  }

  // Register DR-127: the whole zone bar of the time matrix folds, also when it is scrolled sideways.
  test('zones of the time matrix fold on a tap', async ({ page }) => {
    const api = await scenario(page);
    await page.goto(`${DAY}&view=matrix`);
    const zone = page.locator('.mx-zone').first();
    const toggle = zone.getByRole('button');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const lanes = await page.locator('.mx-row').count();
    await page.locator('.mx-wrap').evaluate((el) => el.scrollTo(300, 0));
    const wrap = (await page.locator('.mx-wrap').boundingBox())!;
    const bar = (await zone.boundingBox())!;
    await page.touchscreen.tap(wrap.x + wrap.width - 40, bar.y + bar.height / 2);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(await page.locator('.mx-row').count()).toBeLessThan(lanes);
    await toggle.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.mx-row')).toHaveCount(lanes);
    api.check();
  });

  // The docked editor of Settings → Tables & zones on a laptop: a scroll over the panel reaches the page,
  // a select keeps its chevron inside the control, and the min/max steppers fill their fields.
  test('the docked editor scrolls the page and its controls fill their fields', async ({ page }) => {
    await page.setViewportSize({ width: 1460, height: 706 });
    await zonesScenario(page);
    await page.goto(`${BASE}/settings/zones?tab=tables`);
    await page.getByRole('row').filter({ hasText: 'S1' }).first().click();
    const panel = page.locator('.slideover.docked');
    await expect(panel.getByRole('group', { name: 'Minimaal' })).toBeVisible();
    // The panel slides in; measure once it stands still.
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));

    for (const name of ['Minimaal', 'Maximaal']) {
      // The box already filled the field; its − value + sat on the left with empty room after the +.
      const stepper = panel.getByRole('group', { name });
      const field = stepper.locator('xpath=..');
      const more = stepper.getByRole('button').last();
      const [s, f, m] = [(await stepper.boundingBox())!, (await field.boundingBox())!, (await more.boundingBox())!];
      expect(Math.abs(s.width - f.width)).toBeLessThanOrEqual(1);
      expect(s.x + s.width - (m.x + m.width)).toBeLessThanOrEqual(2);
    }
    const selects = await panel.locator('.edsec .field select, select.selin').all();
    expect(selects.length).toBeGreaterThan(0);
    for (const select of selects) {
      await expect(select).toHaveCSS('appearance', 'none');
      expect(parseFloat(await select.evaluate((el) => getComputedStyle(el).paddingRight))).toBeGreaterThanOrEqual(30);
    }

    // The docked panel lets the scroll through to the page. Headless Chromium chains a wheel past "contain"
    // anyway, so the rule itself is checked; desktop Chrome kept the page still (0 px) without it.
    await expect(panel.locator('.pbody')).toHaveCSS('overscroll-behavior-y', 'auto');
    expect(await page.locator('.work-main').evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(20);
  });

  test('a side panel keeps its swipes to itself', async ({ page }) => {
    const api = await scenario(page);
    await page.goto(`${LIST}&r=new`);
    await expect(page.locator('.slideover .pbody')).toHaveCSS('overscroll-behavior-y', 'contain');
    api.check();
  });
});
