import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { signIn, chooseLanguage, openAdvanced } from './support/actions';
import { readEnvironment, ROOT, sql, startWorker, stopWorker } from './support/environment';
import { confirmationTo } from './support/mail';

// Block B29 end to end, against the real api, worker and database: reservation
// types and colours (RES-015; FEAT-003; register DR-78). The organisation admin
// adds types for Amersfoort and switches the widget question on; a guest must
// choose a type before a time (desktop and 390 px), sees only names, and finds
// the type in the confirmation and on the manage page; the team sees the
// colour and the name in the list, counts and filters per type, and changes
// the type in the editor (audited). Amersfoort only, and the question is
// switched off again afterwards, so the other suites book as before.
//
// With E2E_SCREENSHOTS=1 the steps are also saved under
// docs/implementation/screenshots/b29/ for the product owner's sign-off.

const env = readEnvironment();
const AMERSFOORT = env.locations.amersfoort;
const SHOTS = process.env.E2E_SCREENSHOTS === '1';
const OUT = resolve(ROOT, 'docs/implementation/screenshots/b29');
const run = Date.now().toString(36);
const email = (who: string) => `${who}-${run}@e2e.invalid`;
// Days 50–52 ahead: no other suite books there.
const amsterdam = (days: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(Date.now() + days * 86_400_000);
let worker = 0;
let slug = '';

test.beforeAll(async () => {
  worker = startWorker(env);
  const [row] = await sql<{ public_slug: string }>(env.ownerUrl, 'SELECT public_slug FROM location WHERE id = $1', [
    AMERSFOORT,
  ]);
  slug = row!.public_slug;
  if (SHOTS) mkdirSync(OUT, { recursive: true });
});

test.afterAll(async () => {
  await sql(
    env.ownerUrl,
    'UPDATE location_widget_settings SET reservation_types_enabled = false WHERE location_id = $1',
    [AMERSFOORT],
  );
  if (worker) stopWorker(worker);
});

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  await page.waitForLoadState('networkidle');
  await page.screenshot({ path: resolve(OUT, `${name}.png`), fullPage: true, animations: 'disabled', caret: 'hide' });
}

async function guestPage(browser: Browser, ip: string, viewport: { width: number; height: number }) {
  const context = await browser.newContext({ locale: 'nl-NL', viewport, extraHTTPHeaders: { 'X-Forwarded-For': ip } });
  return context.newPage();
}

/** Books on the public page with the given type; returns the page on the confirmation. */
async function bookWithType(page: Page, type: string, days: number) {
  await page.goto(`/book/${slug}?date=${amsterdam(days)}`);
  const question = page.getByRole('radiogroup', { name: /Waar kom je voor/ });
  await expect(question).toBeVisible();
  const next = page.getByRole('button', { name: /^(Verder|Kies een tijd)/ });
  // The choice comes first: every type has its own times, so none shows before it.
  await expect(page.getByText('Kies eerst waarvoor je komt. Dan zie je de tijden.')).toBeVisible();
  await expect(page.getByRole('group', { name: 'Beschikbare tijden' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Kies waarvoor je komt' })).toBeDisabled();
  await question.getByRole('radio', { name: type }).click();
  await expect(question.getByRole('radio', { name: type })).toHaveAttribute('aria-checked', 'true');
  return { question, next };
}

async function finish(page: Page, name: string, address: string) {
  const first = page.getByRole('group', { name: 'Beschikbare tijden' }).getByRole('button').first();
  await expect(first).toBeVisible();
  await first.click();
  const next = page.getByRole('button', { name: 'Verder' });
  await expect(next).toBeEnabled();
  await next.click();
  await expect(page.getByRole('heading', { name: 'Je gegevens', level: 1 })).toBeVisible();
  await page.getByLabel('Naam', { exact: true }).fill(name);
  await page.getByLabel('E-mailadres').fill(address);
  const phone = page.getByLabel('Mobiel nummer');
  if (await phone.count()) await phone.fill('06 1234 5678');
  await page.getByRole('button', { name: 'Reserveren' }).click();
  await expect(page.getByRole('heading', { name: 'Je tafel staat klaar.', level: 1 })).toBeVisible();
}

const typeOf = async (address: string) =>
  (
    await sql<{ name: string | null }>(
      env.ownerUrl,
      `SELECT t.name FROM reservation r LEFT JOIN reservation_type t ON t.id = r.reservation_type_id
       WHERE r.guest_email = $1`,
      [address],
    )
  )[0]?.name;

test('the admin adds types and switches the widget question on', async ({ page }) => {
  await signIn(page, env.people.admin);
  await expect(page).toHaveURL(/\/(l\/[^/]+\/reservations|select-location)/);
  await page.goto(`/l/${AMERSFOORT}/settings/rtypes`);
  await expect(page.getByRole('heading', { name: 'Reserveringstypes', level: 1 })).toBeVisible();
  for (const [name, colour] of [
    ['High Wine', '#8A5A7A'],
    ['Lunch', '#A8761F'],
  ] as const) {
    await page.getByRole('button', { name: /^Type/ }).click();
    // FEAT-024 P9: the editor saves on its own (DR-161 b); the type is created once it has a name.
    await page.getByRole('button', { name: colour }).click();
    await page.getByLabel(/^Naam\b(?! ·)/).fill(name);
    await page.getByLabel(/^Naam\b(?! ·)/).press('Enter');
    await expect(page.getByRole('row').filter({ hasText: name })).toBeVisible();
  }
  await expect(page.getByText(/^2 types · 2 actief/)).toBeVisible();
  await shot(page, '01-settings-types.desktop.nl');

  await page.goto(`/l/${AMERSFOORT}/settings/wed`);
  // FEAT-024 (DR-161 ao): the questions sit under "More settings" in the editor's Layout tab.
  await page.getByRole('button', { name: 'Meer instellingen' }).click();
  await page.getByRole('switch', { name: 'Vraag naar het reserveringstype' }).click();
  await page.getByRole('button', { name: 'Opslaan' }).first().click();
  await expect(page.getByText('Instelling opgeslagen')).toBeVisible();
  await page.goto(`/l/${AMERSFOORT}/settings/rtypes`);
  await expect(page.getByRole('row').filter({ hasText: 'High Wine' })).toContainText('Zichtbaar');
});

test('a guest chooses a type; the team sees, counts, filters and changes it', async ({ browser }) => {
  const guest = await guestPage(browser, '10.29.0.1', { width: 1280, height: 900 });
  const address = email('type-desktop');
  const { question } = await bookWithType(guest, 'High Wine', 50);
  // Names only: no colour reaches the guest (decision B13).
  expect(await question.locator('.typedot').count()).toBe(0);
  await shot(guest, '02-booking-type.desktop.nl');
  await finish(guest, 'Wendy Wijn', address);
  await expect(guest.locator('.pub-sum')).toContainText('High Wine');
  expect(await typeOf(address)).toBe('High Wine');

  // The confirmation names the type; so does the manage page.
  const message = await confirmationTo(address);
  expect(message).toContain('Waarvoor: High Wine');
  await guest.getByRole('link', { name: 'Reservering beheren' }).click();
  await expect(guest.locator('.pub-sum')).toContainText('High Wine');
  await shot(guest, '03-manage.desktop.nl');
  await guest.context().close();

  // The team: colour and name in the list, counts per type that filter it.
  const page = await browser.newPage();
  await signIn(page, env.people.admin);
  await expect(page).toHaveURL(/\/(l\/[^/]+\/reservations|select-location)/);
  await page.goto(`/l/${AMERSFOORT}/reservations?date=${amsterdam(50)}&view=list`);
  const row = page.getByRole('row').filter({ hasText: 'Wendy Wijn' });
  await expect(row).toContainText('High Wine');
  await expect(row).toHaveClass(/typed/);
  // FEAT-014 item 2: the counts per type are in the Filters menu.
  await page.getByRole('button', { name: 'Meer opties', exact: true }).click();
  const bar = page.getByRole('group', { name: 'Meer opties' });
  await expect(bar.getByRole('button', { name: /High Wine 1/ })).toBeVisible();
  await shot(page, '04-list-types.desktop.nl');
  await bar.getByRole('button', { name: /Lunch 0/ }).click();
  await expect(page.getByRole('row').filter({ hasText: 'Wendy Wijn' })).toHaveCount(0);
  await bar.getByRole('button', { name: /Lunch 0/ }).click();
  await page.keyboard.press('Escape');

  // The editor changes the type; the change is audited with the old and new value.
  await page
    .getByRole('row')
    .filter({ hasText: 'Wendy Wijn' })
    .getByRole('button', { name: 'Wendy Wijn', exact: true })
    .click();
  await openAdvanced(page);
  const types = page.getByRole('group', { name: 'Type', exact: true });
  await expect(types.getByRole('button', { name: 'High Wine' })).toHaveAttribute('aria-pressed', 'true');
  await shot(page, '05-editor-type.desktop.nl');
  // FEAT-024 P5: a choice saves itself at once.
  await types.getByRole('button', { name: 'Lunch' }).click();
  await expect(page.locator('.edcard').getByText('Alle wijzigingen opgeslagen')).toBeVisible();
  await expect.poll(() => typeOf(address)).toBe('Lunch');
  const audit = await sql<{ n: number }>(
    env.ownerUrl,
    `SELECT count(*)::int AS n FROM audit_event a JOIN reservation r ON r.id = a.entity_id
     WHERE r.guest_email = $1 AND a.action = 'reservation.type_changed'`,
    [address],
  );
  expect(audit[0]!.n).toBe(1);

  // Matrix: FEAT-024 P2 fills a live block in the type's colour (prototype typeFel) instead of a band.
  await page.goto(`/l/${AMERSFOORT}/reservations?date=${amsterdam(50)}&view=matrix`);
  const filled = page.locator('.mx-blk.fel').first();
  await expect(filled).toBeVisible();
  expect(await filled.evaluate((e) => (e as HTMLElement).style.getPropertyValue('--tc'))).not.toBe('');
  await shot(page, '06-matrix-types.desktop.nl');
  await page.close();
});

test('at 390 px the question fits and books; in English too', async ({ browser }) => {
  const guest = await guestPage(browser, '10.29.0.2', { width: 390, height: 844 });
  const address = email('type-phone');
  await bookWithType(guest, 'Lunch', 51);
  const overflow = await guest.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await shot(guest, '07-booking-type.phone.nl');
  await chooseLanguage(guest, 'English');
  await expect(guest.getByRole('radiogroup', { name: /What are you coming for/ })).toBeVisible();
  await shot(guest, '08-booking-type.phone.en');
  await chooseLanguage(guest, 'Nederlands');
  await finish(guest, 'Pim Telefoon', address);
  expect(await typeOf(address)).toBe('Lunch');
  await guest.context().close();
});
