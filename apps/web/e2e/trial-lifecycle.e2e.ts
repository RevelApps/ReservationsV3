import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { deliverSignInCode } from './support/actions';
import { readEnvironment, ROOT, sql, startWorker, stopWorker } from './support/environment';
import { confirmationTo } from './support/mail';

// Block B28b end to end, against the real api, worker and database: a
// restaurant signs up, its trial runs out (the dates are moved in the
// database; the hourly job's steps are covered by the api tests), and then
// (DR-83 a, c) the workspace says read-only and offers only the download of
// the data after an emailed confirmation code (passwordless signup, DR-119),
// and the public booking page says closed.
// Desktop (Dutch) and 390 px (English).
//
// With E2E_SCREENSHOTS=1 the steps are also saved under
// docs/implementation/screenshots/b28b/ for the product owner's sign-off.

const env = readEnvironment();
const SHOTS = process.env.E2E_SCREENSHOTS === '1';
const OUT = resolve(ROOT, 'docs/implementation/screenshots/b28b');
const run = Date.now().toString(36);
let worker: number | undefined;

test.beforeAll(() => {
  worker = startWorker(env);
  if (SHOTS) mkdirSync(OUT, { recursive: true });
});

test.afterAll(() => {
  if (worker) stopWorker(worker);
});

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  await page.waitForLoadState('networkidle');
  await page.screenshot({ path: resolve(OUT, `${name}.png`), fullPage: true, animations: 'disabled', caret: 'hide' });
}

async function visitor(browser: Browser, locale: 'nl-NL' | 'en-GB', viewport = { width: 1280, height: 900 }) {
  return (await browser.newContext({ locale, viewport, acceptDownloads: true })).newPage();
}

/** Signs a restaurant up through the real pages and returns its organisation and public slug. */
async function signUp(page: Page, restaurant: string, email: string) {
  await page.goto('/signup');
  await page.getByLabel('Naam van het restaurant').fill(restaurant);
  await page.getByLabel('Plaats').fill('Zwolle');
  await page.getByLabel('Je naam').fill('Rik Ruiter');
  await page.getByLabel('E-mailadres').fill(email);
  await page.getByRole('button', { name: 'Registreren' }).click();
  await expect(page.getByText(/Kijk in je inbox/)).toBeVisible();
  const text = await confirmationTo(email);
  const link = /https?:\/\/[^/\s]+(\/signup\/verify#id=[0-9a-f-]{36}&token=[A-Za-z0-9_-]+)/.exec(text)![1]!;
  await page.goto(link);
  await page.getByRole('button', { name: 'Start mijn proefperiode' }).click();
  await expect(page).toHaveURL(/\/l\/[^/]+\/reservations/);
  const [row] = await sql<{ id: string; public_slug: string }>(
    env.ownerUrl,
    `SELECT o.id, l.public_slug FROM organisation o JOIN location l ON l.organisation_id = o.id WHERE o.name = $1`,
    [restaurant],
  );
  return row!;
}

/** The trial ran out 13 days ago: read-only now (what the hourly job does on day 37). */
async function endTrial(organisationId: string) {
  await sql(
    env.ownerUrl,
    `UPDATE trial_state SET state = 'read_only', verified_at = now() - interval '44 days',
       trial_ends_at = now() - interval '14 days', grace_ends_at = now() - interval '7 days',
       deletion_due_at = now() + interval '83 days', notices = '{}' WHERE organisation_id = $1`,
    [organisationId],
  );
}

test('after the trial the workspace is read-only, the data downloads after an email code and booking is closed', async ({
  browser,
}) => {
  const page = await visitor(browser, 'nl-NL');
  const restaurant = `Bistro Einde ${run}`;
  const org = await signUp(page, restaurant, `trial-end-${run}@e2e.invalid`);
  await expect(page.getByRole('region', { name: 'Aan de slag' })).toBeVisible();
  await endTrial(org.id);

  await page.reload();
  const banner = page.locator('.trial-banner');
  await expect(banner).toContainText('Je proefperiode is voorbij. Je restaurant is alleen nog leesbaar.');
  // Only reading and exporting are offered: the checklist that leads to changes is gone.
  await expect(page.getByRole('region', { name: 'Aan de slag' })).toHaveCount(0);
  await shot(page, '01-read-only.desktop.nl');

  await banner.getByRole('button', { name: 'Gegevens downloaden' }).click();
  // The owner signed up without a password: the download is confirmed with a code sent by email.
  const panel = page.getByRole('region', { name: 'Bevestig met een e-mailcode' });
  const requested = page.waitForResponse((r) => r.url().endsWith('/auth/step-up/email-code/request'));
  await panel.getByRole('button', { name: 'Doorgaan met e-mail' }).click();
  await panel.getByLabel('Code van 6 cijfers').fill(await deliverSignInCode(await (await requested).json()));
  await shot(page, '02-download-code.desktop.nl');
  const download = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Bevestigen' }).click();
  expect((await download).suggestedFilename()).toMatch(/^[a-z0-9-]+-\d{4}-\d{2}-\d{2}\.zip$/);
  await expect(page.getByText('Je gegevens zijn gedownload.')).toBeVisible();

  const audit = await sql<{ n: string }>(
    env.ownerUrl,
    `SELECT count(*) AS n FROM audit_event WHERE organisation_id = $1 AND action = 'organisation.exported'`,
    [org.id],
  );
  expect(Number(audit[0]!.n)).toBe(1);

  // A guest finds the booking page closed (English, 390 px).
  const guest = await visitor(browser, 'en-GB', { width: 390, height: 844 });
  await guest.goto(`/book/${org.public_slug}`);
  await guest.getByRole('button', { name: 'English' }).click();
  await expect(guest.getByRole('heading', { name: 'Online booking is closed' })).toBeVisible();
  await shot(guest, '03-booking-closed.mobile.en');
});
