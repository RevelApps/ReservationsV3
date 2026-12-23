import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { signIn, openAdvanced } from './support/actions';
import { readEnvironment, ROOT, sql, startWorker, stopWorker } from './support/environment';
import { confirmationTo } from './support/mail';

// Block B32 end to end, against the real api, worker and database: Booking
// Experiences (EXP-001; FEAT-007; DR-95). The organisation admin creates an
// experience for Utrecht (17:30 inside 17:00–18:00, a welcome drink per
// person) and publishes it; a guest who picks 19:00 sees the card with their
// own time pre-selected, takes 17:30 (desktop and 390 px) and finds the reward
// on the confirmation, in the e-mail and on the manage page. Floor Staff see
// the gift and record the reward; a manager moving the reservation must keep
// or drop it; the report counts it. With the master switch off the booking
// page asks for no offers. Afterwards the experience is paused and the switch
// is on again, so the other suites book as before.
//
// With E2E_SCREENSHOTS=1 the steps are also saved under
// docs/implementation/screenshots/b32/ for the product owner's sign-off.

const env = readEnvironment();
const UTRECHT = env.locations.utrecht;
const SHOTS = process.env.E2E_SCREENSHOTS === '1';
const OUT = resolve(ROOT, 'docs/implementation/screenshots/b32');
const run = Date.now().toString(36);
const email = (who: string) => `${who}-${run}@e2e.invalid`;
// Days 70–72 ahead: no other suite books there.
const amsterdam = (days: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(Date.now() + days * 86_400_000);
let worker = 0;
let slug = '';

test.beforeAll(async () => {
  worker = startWorker(env);
  const [row] = await sql<{ public_slug: string }>(env.ownerUrl, 'SELECT public_slug FROM location WHERE id = $1', [
    UTRECHT,
  ]);
  slug = row!.public_slug;
  if (SHOTS) mkdirSync(OUT, { recursive: true });
});

test.afterAll(async () => {
  await sql(env.ownerUrl, "UPDATE booking_experience SET status = 'paused' WHERE location_id = $1", [UTRECHT]);
  await sql(
    env.ownerUrl,
    'UPDATE location_widget_settings SET booking_experiences_enabled = true WHERE location_id = $1',
    [UTRECHT],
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

async function pickSeven(page: Page, days: number) {
  await page.goto(`/book/${slug}?date=${amsterdam(days)}`);
  // B37: the first screen shows a spread of times; every time is one tap away.
  await expect(page.getByRole('group', { name: 'Beschikbare tijden' }).getByRole('button').first()).toBeVisible();
  const all = page.getByRole('button', { name: /^Alle tijden/ });
  if (await all.isVisible()) await all.click();
  await page.getByRole('group', { name: 'Beschikbare tijden' }).getByRole('button', { name: '19:00' }).click();
  await page.getByRole('button', { name: 'Verder' }).click();
}

async function details(page: Page, name: string, address: string) {
  await expect(page.getByRole('heading', { name: 'Je gegevens', level: 1 })).toBeVisible();
  await page.getByLabel('Naam', { exact: true }).fill(name);
  await page.getByLabel('E-mailadres').fill(address);
  const phone = page.getByLabel('Mobiel nummer');
  if (await phone.count()) await phone.fill('06 1234 5678');
  await page.getByRole('button', { name: 'Reserveren' }).click();
  await expect(page.getByRole('heading', { name: 'Je tafel staat klaar.', level: 1 })).toBeVisible();
}

const agreementOf = async (address: string) =>
  (
    await sql<{ booked_time: string; original_time: string; status: string }>(
      env.ownerUrl,
      `SELECT to_char(x.booked_time, 'HH24:MI') AS booked_time, to_char(x.original_time, 'HH24:MI') AS original_time, x.status
       FROM reservation r JOIN reservation_experience x ON x.reservation_id = r.id WHERE r.guest_email = $1`,
      [address],
    )
  )[0];

test('the admin creates an experience and publishes it', async ({ page }) => {
  await signIn(page, env.people.admin);
  await expect(page).toHaveURL(/\/(l\/[^/]+\/reservations|select-location)/);
  await page.goto(`/l/${UTRECHT}/settings/bx`);
  await expect(page.getByRole('heading', { name: 'Booking Experiences', level: 1 })).toBeVisible();
  // FEAT-024 P9: as in v48 the master switch is in the header and the editor saves by itself.
  await expect(page.getByRole('switch', { name: 'Booking Experiences in de widget aan' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await page.getByRole('button', { name: 'Experience', exact: true }).click();
  await page.getByRole('group', { name: 'Vaste tijden' }).getByRole('button', { name: '17:30' }).click();
  await page.getByLabel('Voorwaarden voor de gast', { exact: true }).fill('Bij aankomst vóór 18:00.');
  await expect(page.getByLabel('Voorbeeld op de boekingspagina')).toContainText('Kies 17:30 in plaats van');
  // The name last: leaving it creates the experience, paused, with everything above.
  await page.getByLabel(/^Naam/).fill('Vroege vogels');
  await shot(page, '01-settings-editor.desktop.nl');
  await page.getByLabel(/^Naam/).press('Tab');
  const row = page.getByRole('row').filter({ hasText: 'Vroege vogels' });
  const toggle = row.getByRole('switch', { name: 'Experience Vroege vogels actief' });
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect(row).toContainText('0 / 10');
  await shot(page, '02-settings-list.desktop.nl');
});

test('a guest takes the offer: the reward on the confirmation, in the e-mail and on the manage page', async ({
  browser,
}) => {
  const guest = await guestPage(browser, '10.32.0.1', { width: 1280, height: 900 });
  const address = email('bx-desktop');
  await pickSeven(guest, 70);
  const card = guest.getByRole('group', { name: 'Kom iets eerder' });
  await expect(card).toBeVisible();
  await expect(card.getByRole('button', { name: /19:00 – Gewone reservering/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await shot(guest, '03-booking-card.desktop.nl');
  await card.getByRole('button', { name: /17:30 – Inclusief/ }).click();
  await card.getByRole('button', { name: 'Verder' }).click();
  await expect(guest.getByText('Inclusief een gratis welkomstdrankje per persoon.')).toBeVisible();
  await details(guest, 'Vera Vroeg', address);
  await expect(guest.getByText('2× gratis welkomstdrankje')).toBeVisible();
  await shot(guest, '04-confirmation.desktop.nl');
  expect(await agreementOf(address)).toEqual({ booked_time: '17:30', original_time: '19:00', status: 'active' });

  const message = await confirmationTo(address);
  expect(message).toContain('Booking Experience: 2× gratis welkomstdrankje');
  await guest.getByRole('link', { name: 'Reservering beheren' }).click();
  await expect(guest.getByText('2× gratis welkomstdrankje')).toBeVisible();
  await guest.context().close();
});

test('at 390 px the card fits and the guest can keep their own time', async ({ browser }) => {
  const guest = await guestPage(browser, '10.32.0.2', { width: 390, height: 844 });
  const address = email('bx-phone');
  await pickSeven(guest, 71);
  const card = guest.getByRole('group', { name: 'Kom iets eerder' });
  await expect(card).toBeVisible();
  const overflow = await guest.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  for (const option of await card.getByRole('button').all()) {
    expect((await option.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await shot(guest, '05-booking-card.390.nl');
  await card.getByRole('button', { name: 'Verder' }).click();
  await details(guest, 'Pim Telefoon', address);
  await expect(guest.getByText(/welkomstdrankje/)).toHaveCount(0);
  expect(await agreementOf(address)).toBeUndefined();
  await guest.context().close();
});

test('Floor Staff see the gift and record the reward; a move asks to keep or drop it', async ({ browser }) => {
  const floor = await browser.newPage();
  await signIn(floor, env.people.floorStaff);
  await expect(floor).toHaveURL(/\/l\/[^/]+\/reservations/);
  await floor.goto(`/l/${UTRECHT}/reservations?date=${amsterdam(70)}&view=list`);
  const row = floor.getByRole('row').filter({ hasText: 'Vera Vroeg' });
  await expect(row.getByRole('img', { name: 'Booking Experience, beloning nog te verstrekken' })).toBeVisible();
  await row.getByRole('button', { name: 'Vera Vroeg', exact: true }).click();
  await expect(floor.getByRole('heading', { name: 'Booking Experience', level: 3 })).toBeVisible();
  await floor.getByRole('heading', { name: 'Booking Experience', level: 3 }).scrollIntoViewIfNeeded();
  await shot(floor, '06-reward-block.desktop.nl');
  await floor.getByRole('button', { name: 'Beloning verstrekt' }).click();
  await expect(floor.getByText('Beloning geregistreerd')).toBeVisible();
  await expect(row.getByRole('img', { name: 'Booking Experience, beloning verstrekt' })).toBeVisible();
  await expect(floor.getByRole('button', { name: 'Corrigeren' })).toHaveCount(0);
  await floor.context().close();

  const manager = await browser.newPage();
  await signIn(manager, env.people.manager);
  await expect(manager).toHaveURL(/\/l\/[^/]+\/reservations/);
  await manager.goto(`/l/${UTRECHT}/reservations?date=${amsterdam(70)}&view=list`);
  await manager
    .getByRole('row')
    .filter({ hasText: 'Vera Vroeg' })
    .getByRole('button', { name: 'Vera Vroeg', exact: true })
    .click();
  await openAdvanced(manager);
  await manager.getByLabel(/^Tijd\*?$/).selectOption({ label: '18:00' });
  await expect(manager.getByText(/de beloning is afgesproken voor 17:30/)).toBeVisible();
  // Part of the reward was given: it cannot be dropped, only kept.
  await expect(manager.getByRole('radio', { name: 'Beloning laten vervallen' })).toBeDisabled();
  await manager.getByText(/de beloning is afgesproken voor 17:30/).scrollIntoViewIfNeeded();
  await shot(manager, '07-move-warning.desktop.nl');
  // FEAT-024 P5: the move saves itself, but not before staff chose what happens to the reward.
  await expect(
    manager.getByText('Kies bij de Booking Experience of de beloning blijft of vervalt.').first(),
  ).toBeVisible();
  await manager.getByRole('radio', { name: 'Beloning behouden' }).check();
  await expect(manager.locator('.edcard').getByText('Alle wijzigingen opgeslagen')).toBeVisible();
  await expect(manager.getByLabel(/^Tijd\*?$/)).toHaveValue(/18:00$/);
  const [audit] = await sql<{ n: string }>(
    env.ownerUrl,
    "SELECT count(*)::text AS n FROM audit_event WHERE location_id = $1 AND action = 'reservation.experience_kept'",
    [UTRECHT],
  );
  expect(Number(audit!.n)).toBeGreaterThanOrEqual(1);
  await manager.context().close();
});

test('the report counts the experience', async ({ page }) => {
  await signIn(page, env.people.admin);
  await expect(page).toHaveURL(/\/(l\/[^/]+\/reservations|select-location)/);
  await page.goto(`/l/${UTRECHT}/reports?days=7`);
  const card = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Booking Experiences' }) });
  // The bookings are 70 days ahead, outside the last 7 days; the card is there with what was shown and chosen today.
  await expect(card).toBeVisible();
  await expect(card.getByRole('row').filter({ hasText: 'Vroege vogels' })).toBeVisible();
  await shot(page, '08-report.desktop.nl');
});

test('with the master switch off the booking page asks for no offers (P18)', async ({ browser }) => {
  const admin = await browser.newPage();
  await signIn(admin, env.people.admin);
  await expect(admin).toHaveURL(/\/(l\/[^/]+\/reservations|select-location)/);
  await admin.goto(`/l/${UTRECHT}/settings/bx`);
  const master = admin.locator('.screenhead').getByRole('switch');
  await master.click();
  await expect(master).toHaveAttribute('aria-checked', 'false');
  await expect(admin.getByText(/Booking Experiences staan uit/)).toBeVisible();
  await admin.context().close();
  const guest = await guestPage(browser, '10.32.0.3', { width: 1280, height: 900 });
  const asked: string[] = [];
  guest.on('request', (request) => {
    if (request.url().includes('/experiences')) asked.push(request.url());
  });
  await pickSeven(guest, 72);
  await expect(guest.getByRole('heading', { name: 'Je gegevens', level: 1 })).toBeVisible();
  await expect(guest.getByRole('group', { name: 'Kom iets eerder' })).toHaveCount(0);
  expect(asked).toEqual([]);
  await guest.context().close();
});
