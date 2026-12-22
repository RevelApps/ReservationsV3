import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { openMenuGroup, signIn } from './support/actions';
import { readEnvironment, ROOT, sql, startWorker, stopWorker } from './support/environment';

// Block B33 end to end, against the real api, worker and database: Google
// Reservations, phase 1 (GGL-001; FEAT-009 P1–P4, P12; DR-96, DR-97). The
// organisation admin opens Utrecht's Google page (desktop and 390 px), sees
// the tagged link and ticks "I added the link"; a guest on a phone books
// through the link and the booking is stored as Google · link; the status
// becomes "Verbonden" only then; the reservation list and editor say
// "Google · reserveringslink". Paused, a visitor from Google gets the
// closed page while the plain link still books; re-enabling restores it.
// Afterwards Utrecht's Google record is removed and the test booking no
// longer counts as Google, so a rerun starts from the same state.
//
// With E2E_SCREENSHOTS=1 the steps are also saved under
// docs/implementation/screenshots/b33/ for the product owner's sign-off.

const env = readEnvironment();
const UTRECHT = env.locations.utrecht;
const SHOTS = process.env.E2E_SCREENSHOTS === '1';
const OUT = resolve(ROOT, 'docs/implementation/screenshots/b33');
const run = Date.now().toString(36);
const address = `google-${run}@e2e.invalid`;
// Days 73–75 ahead: no other suite books there.
const amsterdam = (days: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(Date.now() + days * 86_400_000);
let worker = 0;
let slug = '';
let phone: string | null = null;

test.beforeAll(async () => {
  worker = startWorker(env);
  const [row] = await sql<{ public_slug: string; phone: string | null }>(
    env.ownerUrl,
    'SELECT public_slug, phone FROM location WHERE id = $1',
    [UTRECHT],
  );
  slug = row!.public_slug;
  phone = row!.phone;
  // The seed has no phone number; the paused page shows it (P4). Restored afterwards.
  await sql(env.ownerUrl, "UPDATE location SET phone = '030 123 4567' WHERE id = $1", [UTRECHT]);
  if (SHOTS) mkdirSync(OUT, { recursive: true });
});

test.afterAll(async () => {
  await sql(env.ownerUrl, 'DELETE FROM google_integration WHERE location_id = $1', [UTRECHT]);
  await sql(env.ownerUrl, 'UPDATE location SET phone = $2 WHERE id = $1', [UTRECHT, phone]);
  await sql(
    env.ownerUrl,
    "UPDATE reservation SET source = 'widget', source_detail = NULL WHERE location_id = $1 AND guest_email = $2",
    [UTRECHT, address],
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

async function admin(browser: Browser, viewport = { width: 1280, height: 900 }) {
  const context = await browser.newContext({ locale: 'nl-NL', viewport });
  const page = await context.newPage();
  await signIn(page, env.people.admin);
  await expect(page).toHaveURL(/\/(l\/[^/]+\/reservations|select-location)/);
  await page.goto(`/l/${UTRECHT}/settings/google`);
  await expect(page.getByRole('heading', { name: 'Google Reservations', level: 1 })).toBeVisible();
  return page;
}

const status = (page: Page) => page.getByTestId('google-status');

test('the admin finds the tagged link and records that it is on Google', async ({ browser }) => {
  const page = await admin(browser);
  await expect(status(page)).toHaveText('Reserveringslink beschikbaar');
  await expect(page.getByRole('textbox', { name: 'Link voor je Google-bedrijfsprofiel' })).toHaveValue(
    new RegExp(`/book/${slug}\\?ref=google$`),
  );
  await expect(page.getByTestId('google-check')).toContainText('Werkt');
  await expect(page.getByRole('region', { name: 'Verbindingsvormen' }).getByText('Nog niet beschikbaar')).toHaveCount(
    2,
  );
  await shot(page, '01-google-page.desktop.nl');
  await page.getByRole('button', { name: 'Ik heb de link bij Google gezet' }).click();
  await expect(status(page)).toHaveText('Wacht op handmatige instelling bij Google');
  await expect(page.getByText(/Je gaf op .* aan dat de link bij Google staat/)).toBeVisible();
  await page.getByRole('heading', { name: 'Verbindingsvormen' }).scrollIntoViewIfNeeded();
  await shot(page, '01b-levels-and-location.desktop.nl');
  await page.context().close();
});

// FEAT-024 P10 (DR-161 ae): the Integrations overview leads to Google and back; unbuilt connectors say so.
test('the Integrations overview shows Google with its status and leads to its page and back', async ({ browser }) => {
  const page = await admin(browser);
  // OS-002: the settings pages are in the menu group Beheer.
  await (await openMenuGroup(page, 'Beheer')).getByRole('link', { name: 'Integraties' }).click();
  await expect(page.getByRole('heading', { name: 'Integraties', level: 1 })).toBeVisible();
  const google = page.locator('#intg-google');
  await expect(google.locator('.pill')).not.toHaveText('');
  for (const name of ['Instagram & Facebook', 'TheFork', 'Mollie · Pay.nl · Adyen']) {
    await expect(page.locator('.intg').filter({ hasText: name })).toContainText('Nog niet beschikbaar');
  }
  await google.getByRole('button').click();
  await expect(page.getByRole('heading', { name: 'Google Reservations', level: 1 })).toBeVisible();
  await (await openMenuGroup(page, 'Beheer')).getByRole('link', { name: 'Meer uit Guestit' }).click();
  await expect(page.getByRole('heading', { name: 'Meer uit Guestit', level: 1 })).toBeVisible();
  await page.context().close();
});

// FEAT-017 (DR-142): Settings is not offered on a phone (≤ 560 px); the narrowest window that shows it is 600 px.
test('at 600 px the Google page fits', async ({ browser }) => {
  const page = await admin(browser, { width: 600, height: 844 });
  await expect(status(page)).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await shot(page, '02-google-page.600.nl');
  await page.context().close();
});

test('a guest books through the link on a phone: Google · link, and only then "Verbonden"', async ({ browser }) => {
  const guest = await guestPage(browser, '10.33.0.1', { width: 390, height: 844 });
  await guest.goto(`/book/${slug}?ref=google&date=${amsterdam(73)}`);
  // B37: the first screen shows a spread of times; every time is one tap away.
  await expect(guest.getByRole('group', { name: 'Beschikbare tijden' }).getByRole('button').first()).toBeVisible();
  const all = guest.getByRole('button', { name: /^Alle tijden/ });
  if (await all.isVisible()) await all.click();
  await guest.getByRole('group', { name: 'Beschikbare tijden' }).getByRole('button', { name: '19:00' }).click();
  await guest.getByRole('button', { name: 'Verder' }).click();
  // A Booking Experience offer may come first: the guest keeps their own time.
  const details = guest.getByRole('heading', { name: 'Je gegevens', level: 1 });
  const offer = guest.locator('.pub-bx');
  await expect(details.or(offer)).toBeVisible();
  if (await offer.isVisible()) await offer.getByRole('button', { name: 'Verder' }).click();
  await expect(details).toBeVisible();
  await guest.getByLabel('Naam', { exact: true }).fill('Gijs Google');
  await guest.getByLabel('E-mailadres').fill(address);
  const phone = guest.getByLabel('Mobiel nummer');
  if (await phone.count()) await phone.fill('06 1234 5678');
  await guest.getByRole('button', { name: 'Reserveren' }).click();
  await expect(guest.getByRole('heading', { name: 'Je tafel staat klaar.', level: 1 })).toBeVisible();
  await shot(guest, '03-booked-via-google.390.nl');
  await guest.context().close();
  const [row] = await sql<{ source: string; source_detail: string | null; channel: string }>(
    env.ownerUrl,
    'SELECT source, source_detail, channel FROM reservation WHERE guest_email = $1',
    [address],
  );
  expect(row).toEqual({ source: 'google', source_detail: 'link', channel: 'online' });

  const page = await admin(browser);
  await expect(status(page)).toHaveText('Verbonden');
  await expect(page.getByText(/Er zijn gasten via je Google-link geboekt — de eerste op/)).toBeVisible();
  await shot(page, '04-connected.desktop.nl');
  await page.goto(`/l/${UTRECHT}/reservations?date=${amsterdam(73)}&view=list`);
  const line = page.getByRole('row').filter({ hasText: 'Gijs Google' });
  await expect(line).toContainText('Google · reserveringslink');
  await line.getByRole('button', { name: 'Gijs Google', exact: true }).click();
  await expect(page.getByTestId('origin-google')).toHaveText('Google · reserveringslink');
  await shot(page, '05-origin-in-editor.desktop.nl');
  await page.context().close();
});

test('paused, a visitor from Google gets the phone page; the plain link books; re-enabling restores', async ({
  browser,
}) => {
  const page = await admin(browser);
  await page.getByRole('button', { name: 'Pauzeren' }).click();
  await expect(status(page)).toHaveText('Gedeactiveerd');
  await expect(page.getByRole('button', { name: 'Weer aanzetten' })).toBeVisible();
  await shot(page, '06-paused.desktop.nl');

  const visitor = await guestPage(browser, '10.33.0.2', { width: 390, height: 844 });
  await visitor.goto(`/book/${slug}?ref=google&date=${amsterdam(74)}`);
  await expect(visitor.getByRole('heading', { name: 'Reserveren via Google kan nu niet', level: 1 })).toBeVisible();
  await expect(visitor.getByText('Je kunt het restaurant bellen: 030 123 4567.')).toBeVisible();
  await expect(visitor.getByRole('button', { name: /^(Verder|Kies een tijd)/ })).toHaveCount(0);
  await shot(visitor, '07-google-paused.390.nl');
  await visitor.goto(`/book/${slug}?date=${amsterdam(74)}`);
  await expect(visitor.getByRole('button', { name: /^(Verder|Kies een tijd)/ })).toBeVisible();
  await visitor.context().close();

  await page.getByRole('button', { name: 'Weer aanzetten' }).click();
  await expect(status(page)).toHaveText('Verbonden');
  const audit = await sql<{ action: string }>(
    env.ownerUrl,
    "SELECT action FROM audit_event WHERE location_id = $1 AND action IN ('google.paused', 'google.on')",
    [UTRECHT],
  );
  expect(audit.map((a) => a.action).sort()).toEqual(['google.on', 'google.paused']);
  await page.context().close();
});
