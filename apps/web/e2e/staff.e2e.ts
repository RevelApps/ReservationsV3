import { expect, test } from '@playwright/test';
import { deliverSignInCode, signIn, chooseLanguage } from './support/actions';
import { mailsTo, readEnvironment } from './support/environment';
import { decoded } from './support/mail';
import type { EmailCodeChallenge } from '@guestit/contracts';

// Block B16 end to end, against the real api and database.

const env = readEnvironment();

test('the public booking entry still follows the browser language', async ({ browser }) => {
  const context = await browser.newContext({ locale: 'en-GB' });
  const page = await context.newPage();
  // Block B37 replaced the placeholder with the booking page; an unknown address answers in English.
  await page.goto('/book/some-restaurant');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('This booking page does not exist');
  await context.close();
});

test('without a session every staff route goes to sign-in (acceptance 1)', async ({ page }) => {
  for (const path of ['/', '/select-location', `/l/${env.locations.utrecht}/reservations`, '/org/overview']) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole('heading', { level: 1, name: 'Welkom bij guestit. one Book' })).toBeVisible();
  }
});

// The day view opens as the time matrix (approved UI; DR-116), also on an empty day.
test('sign-in → empty day view for a manager of one location (acceptance 4)', async ({ page }) => {
  await signIn(page, env.people.manager);
  await expect(page).toHaveURL(new RegExp(`/l/${env.locations.utrecht}/reservations$`));
  await expect(page.getByRole('region', { name: 'Tijdmatrix' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Wissel van locatie' })).toContainText('Utrecht');
  // OS-002: with only the manager's own location there is nothing to switch to; the switch is disabled.
  await expect(page.getByRole('button', { name: 'Wissel van locatie' })).toBeDisabled();
  // Another location of the same organisation answers "not found".
  await page.goto(`/l/${env.locations.amersfoort}/reservations`);
  await expect(page.getByRole('heading', { name: 'Pagina niet gevonden' })).toBeVisible();
  await page.goto('/');
  await expect(page).toHaveURL(new RegExp(`/l/${env.locations.utrecht}/reservations$`));
});

test('an organisation admin chooses between the locations of the organisation', async ({ page }) => {
  await signIn(page, env.people.admin);
  await expect(page).toHaveURL(/\/select-location$/);
  const choices = page.getByRole('list', { name: '2 locaties' }).getByRole('link');
  await expect(choices).toHaveCount(2);
  await choices.filter({ hasText: 'Amersfoort' }).click();
  await expect(page).toHaveURL(new RegExp(`/l/${env.locations.amersfoort}/reservations$`));
  await expect(page.getByRole('button', { name: 'Wissel van locatie' })).toContainText('Amersfoort');
  await page.goto('/select-location');
  await expect(page.getByRole('link', { name: /Amersfoort/ })).toContainText('Laatst gebruikt');
});

test('keyboard only: sign in with Tab and Enter', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('button', { name: /Inloggen Je hebt/ }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('E-mailadres')).toBeFocused();
  await page.keyboard.type(env.people.manager.email);
  const requested = page.waitForResponse((r) => r.url().endsWith('/auth/email-code/request'));
  await page.keyboard.press('Enter');
  const code = await deliverSignInCode(await (await requested).json());
  await expect(page.getByLabel('Code van 6 cijfers')).toBeFocused();
  await page.keyboard.type(code);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: 'Tijdmatrix' })).toBeVisible();
  // The day moves with the keyboard too.
  await page.getByRole('button', { name: 'Volgende dag' }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\?date=\d{4}-\d{2}-\d{2}$/);
  // The day buttons count from the day they show: wait until the view shows the new day before going back.
  const shown = new URL(page.url()).searchParams.get('date');
  await expect(page.locator(`time[datetime="${shown}"]`)).toBeVisible();
  // FEAT-024 P2: no Today button; the previous day brings back today (and drops the date from the address).
  await page.getByRole('button', { name: 'Vorige dag' }).focus();
  await page.keyboard.press('Enter');
  await expect(page).not.toHaveURL(/date=/);
});

// DR-203: the code e-mail's button signs in at once, only in the browser that asked for the code.
test('the direct link of the code e-mail signs in here and nowhere else', async ({ page, browser }) => {
  await page.goto('/login');
  await page.getByRole('button', { name: /Inloggen Je hebt/ }).click();
  await page.getByLabel('E-mailadres').fill(env.people.floorStaff.email);
  const requested = page.waitForResponse((r) => r.url().endsWith('/auth/email-code/request'));
  await page.getByRole('button', { name: 'Doorgaan met e-mail' }).click();
  const challenge = (await (await requested).json()) as EmailCodeChallenge;
  const code = await deliverSignInCode(challenge);
  const link = `/login#id=${challenge.challengeId}&code=${code}`;
  expect(decoded(mailsTo(env.people.floorStaff.email).at(-1)!)).toContain(link);
  expect((await page.request.get('/mail/guestit-one-white.png')).headers()['content-type']).toBe('image/png');

  const elsewhere = await browser.newContext({ locale: 'nl-NL' });
  const other = await elsewhere.newPage();
  await other.goto(link);
  await expect(other.getByText(/werkt alleen in de browser waarin je de code hebt aangevraagd/)).toBeVisible();
  await expect(other.getByLabel('E-mailadres')).toBeVisible();
  await elsewhere.close();

  const opened = await page.context().newPage();
  await opened.goto(link);
  await expect(opened).toHaveURL(new RegExp(`/l/${env.locations.utrecht}/`));
  expect(opened.url()).not.toContain(code);
});

test('a wrong code shows one generic message', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('button', { name: /Inloggen Je hebt/ }).click();
  await page.getByLabel('E-mailadres').fill('unknown@e2e.invalid');
  await page.getByRole('button', { name: 'Doorgaan met e-mail' }).click();
  await page.getByLabel('Code van 6 cijfers').fill('123456');
  await page.getByRole('button', { name: 'Inloggen met code' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByLabel('Code van 6 cijfers')).toHaveValue('');
});

// The password stays as a small backup next to the email code (owner 2026-11-24, DR-119).
test('sign in with password as a backup; a wrong password gets the generic message', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('button', { name: /Inloggen Je hebt/ }).click();
  await page.getByLabel('E-mailadres').fill(env.people.floorStaff.email);
  await page.getByRole('button', { name: 'Inloggen met wachtwoord' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Inloggen met wachtwoord' })).toBeVisible();
  await expect(page.getByLabel('E-mailadres')).toHaveValue(env.people.floorStaff.email);
  await expect(page.getByRole('link', { name: 'Wachtwoord vergeten?' })).toHaveAttribute('href', '/forgot-password');
  await page.getByLabel('Wachtwoord', { exact: true }).fill('niet het goede wachtwoord');
  await page.getByRole('button', { name: 'Inloggen', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Deze combinatie van e-mailadres en wachtwoord klopt niet.');
  await expect(page.getByLabel('Wachtwoord', { exact: true })).toHaveValue('');
  await page.getByLabel('Wachtwoord', { exact: true }).fill(env.people.floorStaff.password);
  await page.getByRole('button', { name: 'Inloggen', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/l/${env.locations.utrecht}/`));
});

test('language switch keeps unsaved input and is saved for the user (acceptances 5 and 6)', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('button', { name: /Inloggen Je hebt/ }).click();
  await page.getByLabel('E-mailadres').fill('half-typed@exam');
  await chooseLanguage(page, 'English');
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
  await expect(page.getByLabel('Email address')).toHaveValue('half-typed@exam');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Welcome to guestit. one Book' })).toBeVisible();

  // Signed in (stored language Dutch wins after sign-in), switch with a half-typed PIN.
  await signIn(page, env.people.manager);
  await expect(page.getByRole('region', { name: 'Tijdmatrix' })).toBeVisible();
  // FEAT-024 P1: My account is in the user menu.
  await page.getByRole('button', { name: 'Gebruikersmenu' }).click();
  await page.getByRole('menuitem', { name: 'Mijn account' }).click();
  await page.getByLabel('Nieuwe pincode').fill('1234');
  const saved = page.waitForResponse((r) => r.url().endsWith('/api/auth/locale') && r.request().method() === 'PUT');
  await chooseLanguage(page, 'English');
  expect((await saved).status()).toBe(204);
  await expect(page.getByRole('heading', { level: 1, name: 'My account' })).toBeVisible();
  await expect(page.getByLabel('New PIN')).toHaveValue('1234');

  // The choice survives a reload before signing in, and belongs to the user after it:
  // a fresh browser (Dutch on the sign-in page) shows English after signing in.
  const fresh = await page.context().browser()!.newContext();
  const other = await fresh.newPage();
  await signIn(other, env.people.manager);
  await expect(other.getByRole('region', { name: 'Time matrix' })).toBeVisible();
  // Back to Dutch for the other tests.
  const restored = other.waitForResponse((r) => r.url().endsWith('/api/auth/locale') && r.status() === 204);
  await chooseLanguage(other, 'Nederlands');
  await restored;
  await expect(other.getByRole('region', { name: 'Tijdmatrix' })).toBeVisible();
  await fresh.close();
});

test('a 409 shows a message and refreshes the data (acceptance 2)', async ({ page }) => {
  await signIn(page, env.people.manager);
  await expect(page.getByRole('region', { name: 'Tijdmatrix' })).toBeVisible();
  // FEAT-024 P1: My account is in the user menu.
  await page.getByRole('button', { name: 'Gebruikersmenu' }).click();
  await page.getByRole('menuitem', { name: 'Mijn account' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Mijn account' })).toBeVisible();
  // The api has no 409 on this route yet; the browser stands in for a stale version.
  await page.route('**/api/auth/locale', (route) =>
    route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: { type: 'conflict', code: 'VERSION_CONFLICT', message: 'stale' } }),
    }),
  );
  const refetch = page.waitForResponse((r) => r.url().endsWith('/api/me') && r.ok());
  await chooseLanguage(page, 'English');
  await expect(page.getByText(/Someone else changed this in the meantime/)).toBeVisible();
  await refetch;
  await page.unroute('**/api/auth/locale');
  // The refreshed data still says Dutch; put the screen back.
  await chooseLanguage(page, 'Nederlands');
});

test('a session ended elsewhere sends the user to sign-in with a message', async ({ browser }) => {
  const first = await browser.newContext();
  const second = await browser.newContext();
  const a = await first.newPage();
  const b = await second.newPage();
  await signIn(a, env.people.manager);
  await expect(a.getByRole('region', { name: 'Tijdmatrix' })).toBeVisible();
  await signIn(b, env.people.manager);
  // FEAT-024 P1: My account is in the user menu.
  await b.getByRole('button', { name: 'Gebruikersmenu' }).click();
  await b.getByRole('menuitem', { name: 'Mijn account' }).click();
  await b.getByRole('button', { name: 'Alle andere sessies beëindigen' }).click();
  await expect(b.getByText('Geen andere sessies.')).toBeVisible();

  // FEAT-024 P1: My account is in the user menu.
  await a.getByRole('button', { name: 'Gebruikersmenu' }).click();
  await a.getByRole('menuitem', { name: 'Mijn account' }).click();
  await expect(a).toHaveURL(/\/login\?.*reason=ended/);
  await expect(a.getByText('Je sessie is verlopen of beëindigd. Log opnieuw in.')).toBeVisible();
  await first.close();
  await second.close();
});

test('PIN switch on a trusted device, with inline step-up and no pop-up dialog (acceptance 7)', async ({ page }) => {
  page.on('dialog', () => {
    throw new Error('no browser dialogs');
  });
  await signIn(page, env.people.manager);
  // FEAT-024 P1: My account is in the user menu.
  await page.getByRole('button', { name: 'Gebruikersmenu' }).click();
  await page.getByRole('menuitem', { name: 'Mijn account' }).click();
  await page.getByLabel('Naam van het apparaat').fill('iPad entree e2e');
  await page.getByRole('button', { name: 'Dit apparaat vertrouwen' }).click();

  // Step-up appears in the page, with focus in the password field.
  const panel = page.getByRole('region', { name: 'Bevestig met je wachtwoord' });
  await expect(panel).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(panel.getByLabel('Wachtwoord', { exact: true })).toBeFocused();
  await page.keyboard.type(env.people.manager.password);
  await page.keyboard.press('Enter');
  await expect(page.getByText(/Dit apparaat is vertrouwd voor/)).toBeVisible();

  // The next person switches with their PIN.
  await page.getByRole('button', { name: 'Gebruikersmenu' }).click();
  await page.getByRole('menuitem', { name: 'Wisselen met pincode' }).click();
  await expect(page.getByRole('heading', { name: 'Wie werkt er?' })).toBeVisible();
  await page.getByRole('button', { name: /Hanna Host/ }).click();
  const pin = page.getByLabel('Pincode van Hanna Host');
  await expect(pin).toBeFocused();
  await pin.fill('000000');
  await page.getByRole('button', { name: 'Wisselen', exact: true }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await pin.fill(env.people.host.pin);
  await page.getByRole('button', { name: 'Wisselen', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/l/${env.locations.utrecht}/reservations$`));
  await expect(page.getByRole('region', { name: 'Tijdmatrix' })).toBeVisible();
  await page.getByRole('button', { name: 'Gebruikersmenu' }).click();
  await expect(page.getByRole('menu')).toContainText('Hanna Host');
  await expect(page.getByRole('menu')).toContainText('Ingelogd met pincode');
});
