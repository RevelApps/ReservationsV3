import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { signIn, openAdvanced } from './support/actions';
import { type Person, readEnvironment, sql } from './support/environment';

// FEAT-014 end to end, against the real api and database (Chromium, built app):
// - AC-1: Bookings and Tables have one toolbar: the same box (place, width,
//   height) at 1280 and 1920 px, 44 px controls, Walk-in and Reservation at the
//   same place, and no counters in it.
// - AC-2: every filter is in the Filters menu (zone, status, visit, type, no
//   table yet, invoice details); an active filter shows on the button; Escape
//   closes the menu and gives the focus back; the type-chip row is gone.
// - AC-3: the panel tabs stay in view while the panel body scrolls.
// - Item 6: New guest creates a guest profile without a reservation.
// - Item 8: at 1280, 1440 and 1920 px no settings screen has a box that hides
//   content it cannot scroll to (the prototype's settings-list bug).
// Today (AC-4, AC-5) and Messages (AC-6) are covered by today and phone e2e.

const env = readEnvironment();
const UTRECHT = env.locations.utrecht;
const run = Date.now().toString(36);
// Day 83 ahead: no other suite books there.
const DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(Date.now() + 83 * 86_400_000);
const SHOTS = process.env.E2E_SCREENSHOTS === '1';
const OUT = resolve(import.meta.dirname, '../test-results/feat-014');
const ids: string[] = [];

test.beforeAll(() => {
  if (SHOTS) mkdirSync(OUT, { recursive: true });
});
test.afterAll(async () => {
  if (!ids.length) return;
  await sql(
    env.ownerUrl,
    `UPDATE reservation SET booking_status = 'cancelled', cancelled_at = now() WHERE id = ANY($1::uuid[])`,
    [ids],
  );
});

async function open(
  browser: Browser,
  viewport: { width: number; height: number },
  person: Person = env.people.manager,
) {
  const page = await (await browser.newContext({ locale: 'nl-NL', viewport })).newPage();
  await signIn(page, person);
  await expect(page).not.toHaveURL(/\/login/);
  return page;
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  await page.screenshot({ path: resolve(OUT, `${name}.png`), animations: 'disabled', caret: 'hide' });
}

/** One reservation through the real API as the signed-in user; returns its id. */
function book(page: Page, time: string, name: string, note: string): Promise<string> {
  return page.evaluate(
    async ({ location, date, time, name, note }) => {
      const csrf = decodeURIComponent(document.cookie.match(/__Host-guestit_csrf=([^;]+)/)?.[1] ?? '');
      const me = (await (await fetch('/api/me')).json()) as { memberships: { organisationId: string | null }[] };
      const org = me.memberships.find((m) => m.organisationId)!.organisationId!;
      const base = `/api/orgs/${org}/locations/${location}`;
      const floor = (await (await fetch(`${base}/floor?date=${date}`)).json()) as { zones: { id: string }[] };
      const res = await fetch(`${base}/reservations`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({
          date,
          time,
          partySize: 2,
          channel: 'counter',
          source: 'phone',
          seat: { type: 'zone', id: floor.zones[0]!.id },
          guest: { name },
          language: 'nl',
          note,
        }),
      });
      if (res.status !== 201) throw new Error(`booking: ${res.status} ${await res.text()}`);
      return ((await res.json()) as { reservation: { id: string } }).reservation.id;
    },
    { location: UTRECHT, date: DATE, time, name, note },
  );
}

const box = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
    });

test('Bookings and Tables have one toolbar: same place and size, 44 px, no counters (AC-1)', async ({ browser }) => {
  for (const width of [1280, 1920]) {
    const page = await open(browser, { width, height: 900 });
    const measure = async (path: string) => {
      await page.goto(`/l/${UTRECHT}/${path}`);
      const bar = page.locator('.resscreen > .planhead');
      await expect(bar.getByRole('button', { name: /^Reservering/ })).toBeVisible();
      const right = bar.locator('.ph-right');
      // The same two actions end the toolbar, in the same order and at the same place.
      await expect(right.getByRole('button', { name: /^(Walk-in|Reservering)/ })).toHaveText([
        /Walk-in/,
        /Reservering/,
      ]);
      const heights = await bar
        // Each control as a whole: a segment counts with its border, not its inner buttons.
        .locator(
          ':is(.ph-left, .ph-mid, .ph-right, .datenav, .filterwrap) > :is(button, .iconseg, .srch, .tbselect), .zoneseg',
        )
        .evaluateAll((els) =>
          els.filter((el) => el.getClientRects().length).map((el) => el.getBoundingClientRect().height),
        );
      for (const height of heights)
        expect(height, `control height on ${path} at ${width}px`).toBeGreaterThanOrEqual(44);
      // No visible title, but screen readers still find the page's heading.
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
      await expect(bar).not.toContainText(/reserveringen ·|tafels bezet|gasten$/);
      await shot(page, `toolbar-${path.split('?')[0]}-${width}`);
      return {
        bar: await box(page, '.resscreen > .planhead'),
        add: await box(page, '.resscreen > .planhead .ph-right .btn-primary'),
        walkIn: await box(page, '.resscreen > .planhead .ph-right .walkinbtn'),
      };
    };
    const bookings = await measure('reservations');
    const tables = await measure('floor');
    expect(tables.bar, `toolbar box at ${width}px`).toEqual(bookings.bar);
    expect(tables.add, `Reservation button at ${width}px`).toEqual(bookings.add);
    expect(tables.walkIn, `Walk-in button at ${width}px`).toEqual(bookings.walkIn);
    // One row: 44 px controls above the toolbar's 10 px spacing and its 1 px line.
    expect(bookings.bar.height).toBe(44 + 10 + 1);
    await page.context().close();
  }
});

test('every filter is in Meer opties (OS-002 § 8.2); the button shows what is active; Escape closes it (AC-2)', async ({
  browser,
}) => {
  const page = await open(browser, { width: 1440, height: 900 });
  await page.goto(`/l/${UTRECHT}/reservations?date=${DATE}`);
  await expect(page.locator('#day-title')).toBeVisible();
  await expect(page.locator('.typebar')).toHaveCount(0);
  const button = page.getByRole('button', { name: 'Meer opties', exact: true });
  await button.click();
  const menu = page.getByRole('group', { name: 'Meer opties' });
  await expect(menu).toBeVisible();
  for (const label of ['Status', 'Bezoek', 'Verder'])
    await expect(menu.getByText(label, { exact: true })).toBeVisible();
  const zones = await page.evaluate(
    (location) =>
      fetch('/api/me')
        .then((r) => r.json())
        .then((me: { memberships: { organisationId: string | null }[] }) =>
          fetch(
            `/api/orgs/${me.memberships.find((m) => m.organisationId)!.organisationId}/locations/${location}/floor`,
          ).then((r) => r.json() as Promise<{ zones: { archived: boolean }[] }>),
        )
        .then((floor) => floor.zones.filter((z) => !z.archived).length),
    UTRECHT,
  );
  if (zones > 1) await expect(menu.getByText('Zone', { exact: true })).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Zonder tafel' })).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Met factuurgegevens' })).toBeVisible();
  // Non-modal: the screen behind stays usable while the menu is open.
  // OS-002 § 8.2: the search is an action in the same menu.
  await expect(menu.getByRole('button', { name: 'Zoek een gast of tafel' })).toBeEnabled();
  await shot(page, 'filters-menu-1440');

  await menu.getByRole('button', { name: 'Zonder tafel' }).click();
  await expect(page.getByRole('button', { name: 'Meer opties, Filters, 1 actief' })).toBeVisible();
  await expect(page.locator('.filtercount')).toHaveText('1');
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(page.getByRole('button', { name: 'Meer opties, Filters, 1 actief' })).toBeFocused();
  // Clearing is in the menu too.
  await page.getByRole('button', { name: 'Meer opties, Filters, 1 actief' }).click();
  await page.getByRole('group', { name: 'Meer opties' }).getByRole('button', { name: 'Filters wissen' }).click();
  await expect(button).toBeVisible();
  // A click outside closes it.
  await page.locator('#main').click({ position: { x: 4, y: 4 } });
  await expect(page.getByRole('group', { name: 'Meer opties' })).toBeHidden();
  await page.context().close();
});

test('the panel tabs stay in view while the panel body scrolls (AC-3)', async ({ browser }) => {
  const page = await open(browser, { width: 1280, height: 640 });
  await page.goto(`/l/${UTRECHT}/today`);
  const id = await book(page, '18:00', `Tabs ${run}`, 'Een lange notitie zodat het paneel moet scrollen.');
  ids.push(id);
  await page.goto(`/l/${UTRECHT}/reservations?date=${DATE}&r=${id}`);
  await openAdvanced(page);
  const tabs = page.getByRole('tablist', { name: /Onderdelen|tabs/i }).or(page.locator('.edcard .pivot'));
  await expect(tabs.first()).toBeInViewport();
  const scrolled = await page.locator('.edcard .pbody').evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop;
  });
  expect(scrolled, 'the panel body scrolls').toBeGreaterThan(0);
  await expect(tabs.first()).toBeInViewport();
  await shot(page, 'panel-tabs-scrolled');
  await page.context().close();
});

test('New guest creates a guest profile; the profile autosaves and Delete anonymises (item 6, FEAT-024 P6)', async ({
  browser,
}) => {
  const page = await open(browser, { width: 1280, height: 900 });
  await page.goto(`/l/${UTRECHT}/guests`);
  await expect(page.getByRole('heading', { name: 'Gasten', level: 1 })).toBeVisible();
  // OS-002: the guest list is "Gastenbestand" in the menu group Gasten.
  await page.getByRole('navigation', { name: 'Hoofdmenu' }).getByRole('button', { name: 'Gasten' }).click();
  await expect(page.getByRole('group', { name: 'Gasten' }).getByRole('link', { name: 'Gastenbestand' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Gast', exact: true }).click();
  const form = page.getByRole('form', { name: /Nieuwe gast/ }).or(page.locator('form.edcard'));
  await form.getByRole('button', { name: 'Gast aanmaken' }).click();
  await expect(form.getByRole('alert')).toContainText('Vul de naam van de gast in.');
  const name = `Nieuwe Gast ${run}`;
  await form.getByLabel('Naam', { exact: true }).fill(name);
  await form.getByLabel('E-mail', { exact: true }).fill(`gast-${run}@e2e.invalid`);
  await shot(page, 'new-guest');
  await form.getByRole('button', { name: 'Gast aanmaken' }).click();
  await expect(page.getByText(`Gast ${name} aangemaakt.`)).toBeVisible();
  // FEAT-024 P6: the list is the prototype's table, and the new profile opens in the right pane.
  await expect(page.getByRole('table', { name: 'Gasten' }).getByText(name, { exact: true })).toBeVisible();
  const profile = page.getByRole('region', { name });
  await expect(profile.getByText('Alle wijzigingen opgeslagen')).toBeVisible();
  await shot(page, 'guests-list');
  const rows = await sql<{ id: string; reservations: string }>(
    env.ownerUrl,
    `SELECT g.id, (SELECT count(*) FROM reservation r WHERE r.guest_id = g.id)::text AS reservations
       FROM guest g WHERE g.name = $1`,
    [name],
  );
  expect(rows).toHaveLength(1);
  expect(rows[0]!.reservations).toBe('0');
  const audit = await sql<{ n: string }>(
    env.ownerUrl,
    `SELECT count(*)::text AS n FROM audit_event WHERE entity_id = $1 AND action LIKE 'guest.%'`,
    [rows[0]!.id],
  );
  expect(Number(audit[0]!.n)).toBeGreaterThan(0);

  // The team note is saved when the field is left (autosave, version-checked).
  const note = profile.getByLabel('Notitie voor het team');
  await note.fill('Graag bij het raam');
  await note.blur();
  await expect
    .poll(
      async () =>
        (await sql<{ notes: string | null }>(env.ownerUrl, 'SELECT notes FROM guest WHERE id = $1', [rows[0]!.id]))[0]!
          .notes,
    )
    .toBe('Graag bij het raam');
  await shot(page, 'guest-profile');

  // Delete anonymises, with a reason.
  await profile.getByRole('button', { name: 'Gast verwijderen' }).click();
  await profile.getByLabel('Reden').fill('Verzoek van de gast');
  await profile.getByRole('button', { name: 'Anonimiseren' }).click();
  await expect(page.getByText(`${name} verwijderd (geanonimiseerd).`)).toBeVisible();
  const gone = await sql<{ name: string | null; anonymised: boolean }>(
    env.ownerUrl,
    'SELECT name, anonymised_at IS NOT NULL AS anonymised FROM guest WHERE id = $1',
    [rows[0]!.id],
  );
  expect(gone[0]).toEqual({ name: null, anonymised: true });
  await expect(page.getByRole('table', { name: 'Gasten' }).getByText(name, { exact: true })).toHaveCount(0);
  await page.context().close();
});

const SETTINGS = ['general', 'hours', 'avail', 'zones', 'stay', 'arrival', 'rules', 'gtags', 'rtags', 'phases'].concat([
  'rtypes',
  'offers',
  'bx',
  'widget',
  'emails',
  'messages',
  'google',
  'pos',
  'import',
  'staff',
  'hq',
]);

test('Today: five tiles, the occupancy details and the chart cards (FEAT-024 P7)', async ({ browser }) => {
  const page = await open(browser, { width: 1440, height: 900 });
  await page.goto(`/l/${UTRECHT}/today`);
  const id = await book(page, '18:00', `Vandaag ${run}`, 'Bij het raam');
  ids.push(id);
  await page.goto(`/l/${UTRECHT}/today?date=${DATE}`);
  // FEAT-024 P10 part 3: the Reviews tile counts Guestit's own reviews (none yet here).
  await expect(page.getByText('Nog geen reviews')).toBeVisible();
  const tile = page.getByRole('button', { name: /Bezetting/ });
  await tile.click();
  await expect(tile).toHaveAttribute('aria-expanded', 'true');
  const details = page.getByRole('region', { name: /^Bezetting / });
  await expect(details.getByText('tafels met een reservering')).toBeVisible();
  // The booking has no table yet: it counts under "still without a table" and in its service.
  await expect(details.getByText('nog zonder tafel')).toBeVisible();
  await expect(details.getByText('Per dienst')).toBeVisible();
  await expect(details.getByText('Per tafel · gasten / plaatsen')).toBeVisible();
  for (const title of [
    'Bezetting door de dag',
    'Aankomsten per uur',
    'Gasten komende 7 dagen',
    'Gasten per type',
    'Reserveringen per herkomst',
    'Reserveringen per groepsgrootte',
    'Reserveringen per status',
  ]) {
    await expect(page.getByRole('region', { name: title, exact: true })).toBeVisible();
  }
  await shot(page, 'today-details');
  await page.context().close();
});

test('no settings list hides content it cannot scroll to, on wide screens (item 8)', async ({ browser }) => {
  test.setTimeout(180_000);
  for (const width of [1280, 1440, 1920]) {
    const page = await open(browser, { width, height: 800 }, env.people.admin);
    for (const key of SETTINGS) {
      await page.goto(`/l/${UTRECHT}/settings/${key}`);
      await expect(page.locator('#main h1').first()).toBeVisible();
      await page.waitForLoadState('networkidle');
      const stuck = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('#main *')]
          .filter((el) => {
            if (el.clientHeight < 80 || el.closest('[aria-hidden="true"], svg')) return false;
            const style = getComputedStyle(el);
            return (
              (style.overflowY === 'hidden' || style.overflowY === 'clip') && el.scrollHeight > el.clientHeight + 2
            );
          })
          .map(
            (el) => `${el.tagName.toLowerCase()}.${[...el.classList].join('.')} ${el.clientHeight}/${el.scrollHeight}`,
          ),
      );
      expect(stuck, `settings/${key} at ${width}px`).toEqual([]);
      // The page itself reaches its last element.
      const reaches = await page.evaluate(() => {
        const main = document.querySelector<HTMLElement>('#main')!;
        main.scrollTop = main.scrollHeight;
        const scroller = main.scrollHeight > main.clientHeight ? main : document.scrollingElement!;
        scroller.scrollTop = scroller.scrollHeight;
        // Content inside a box that scrolls on its own (FEAT-021: the widget editor and its preview) is reached there.
        const inOwnScroller = (el: HTMLElement) => {
          for (let up = el.parentElement; up && up !== main; up = up.parentElement) {
            const y = getComputedStyle(up).overflowY;
            if ((y === 'auto' || y === 'scroll') && up.scrollHeight > up.clientHeight) return true;
          }
          return false;
        };
        const last = [...main.querySelectorAll<HTMLElement>('*')]
          .filter((el) => el.getClientRects().length && !inOwnScroller(el))
          .pop();
        return !last || last.getBoundingClientRect().bottom <= window.innerHeight + 2;
      });
      expect(reaches, `settings/${key} at ${width}px: the end is reachable`).toBe(true);
    }
    await page.context().close();
  }
});
