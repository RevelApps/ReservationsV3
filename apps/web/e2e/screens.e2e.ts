import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { signIn } from './support/actions';
import { readEnvironment, ROOT } from './support/environment';

// Screenshots of every block B16 screen in Dutch and English for the product
// owner's visual review (register DR-28). Run on purpose only:
//   E2E_SCREENSHOTS=1 npm run test:e2e
// They are committed under docs/implementation/screenshots/b16/.

const env = readEnvironment();
const OUT = resolve(ROOT, 'docs/implementation/screenshots/b16');

test.skip(process.env.E2E_SCREENSHOTS !== '1', 'screenshots are made on request (E2E_SCREENSHOTS=1)');

const LANGS = [
  { lang: 'nl', english: false },
  { lang: 'en', english: true },
] as const;

for (const { lang, english } of LANGS) {
  test(`screens in ${lang}`, async ({ browser }) => {
    mkdirSync(OUT, { recursive: true });
    const context = await browser.newContext({
      locale: english ? 'en-GB' : 'nl-NL',
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();
    const shot = async (name: string) => {
      await page.waitForLoadState('networkidle');
      await page.screenshot({ path: resolve(OUT, `${name}.${lang}.png`), animations: 'disabled', caret: 'hide' });
    };
    const toLanguage = async (p: Page) => {
      if (english) await p.getByRole('button', { name: 'English' }).first().click();
    };

    // Before signing in.
    await page.goto('/login');
    await toLanguage(page);
    await shot('01-sign-in');
    await page.goto('/forgot-password');
    await shot('02-forgot-password');
    await page.goto(`/reset-password#token=${'x'.repeat(43)}`);
    await shot('03-reset-password');
    await page.goto(`/accept-invitation#token=${'y'.repeat(43)}`);
    await shot('04-accept-invitation');
    await page.goto('/pin');
    await shot('05-pin-not-trusted');

    // An organisation admin: the location picker.
    await page.goto('/login');
    await page.getByLabel(english ? 'Email address' : 'E-mailadres').fill(env.people.admin.email);
    await page.getByLabel(english ? 'Password' : 'Wachtwoord', { exact: true }).fill(env.people.admin.password);
    await page.getByRole('button', { name: english ? 'Sign in' : 'Inloggen' }).click();
    await expect(page).toHaveURL(/select-location/);
    await toLanguage(page);
    await shot('06-select-location');
    if (english) {
      // Leave the admin's stored language Dutch (the language follows the user).
      await page.getByRole('link', { name: /Utrecht/ }).click();
      const saved = page.waitForResponse((r) => r.url().endsWith('/api/auth/locale'));
      await page.getByRole('button', { name: 'Nederlands' }).first().click();
      await saved;
    }
    await context.clearCookies();

    // A manager: day view, account, step-up, PIN switch.
    await page.goto('/login');
    await page.getByRole('button', { name: 'Nederlands' }).click();
    await signIn(page, env.people.manager);
    await expect(page).toHaveURL(/reservations$/);
    await toLanguage(page);
    await expect(
      page.getByRole('heading', { level: 2, name: english ? 'No reservations' : 'Geen reserveringen' }),
    ).toBeVisible();
    await shot('07-day-view-empty');
    await page.getByRole('button', { name: english ? 'Switch location' : 'Wissel van locatie' }).click();
    await shot('08-location-switch-open');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: english ? 'User menu' : 'Gebruikersmenu' }).click();
    await shot('09-user-menu-open');
    await page.keyboard.press('Escape');
    await page.getByRole('link', { name: english ? 'My account' : 'Mijn account' }).click();
    await expect(page.getByRole('heading', { level: 1, name: english ? 'My account' : 'Mijn account' })).toBeVisible();
    await expect(page.getByText(english ? 'This session' : 'Deze sessie')).toBeVisible();
    await shot('10-account');
    await page.getByLabel(english ? 'Device name' : 'Naam van het apparaat').fill('iPad');
    await page.getByRole('button', { name: english ? 'Trust this device' : 'Dit apparaat vertrouwen' }).click();
    const panel = page.getByRole('region', {
      name: english ? 'Confirm with your password' : 'Bevestig met je wachtwoord',
    });
    await expect(panel).toBeVisible();
    await panel.scrollIntoViewIfNeeded();
    await shot('11-step-up-inline');
    await page.keyboard.type(env.people.manager.password);
    await page.keyboard.press('Enter');
    await expect(
      page.getByText(english ? /This device is trusted for/ : /Dit apparaat is vertrouwd voor/),
    ).toBeVisible();
    await page.goto('/pin');
    await page.getByRole('button', { name: /Hanna Host/ }).click();
    await expect(page.getByLabel(english ? 'PIN of Hanna Host' : 'Pincode van Hanna Host')).toBeFocused();
    await shot('12-pin-switch');
    await page.goto('/does-not-exist');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await shot('13-not-found');

    // Leave the manager's stored language Dutch.
    if (english) {
      await page.goto(`/l/${env.locations.utrecht}/reservations`);
      const saved = page.waitForResponse((r) => r.url().endsWith('/api/auth/locale'));
      await page.getByRole('button', { name: 'Nederlands' }).first().click();
      await saved;
    }
    await context.close();
  });
}
