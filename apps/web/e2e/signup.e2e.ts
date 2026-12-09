import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { hash } from '@node-rs/argon2';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { signIn, signInWithCode, chooseLanguage } from './support/actions';
import { type Person, readEnvironment, ROOT, sql, startWorker, stopWorker } from './support/environment';
import { confirmationTo } from './support/mail';

// Block B28a end to end, against the real api, worker and database:
// self-registration (FEAT-002; decisions B1, B5; register DR-81). A
// restaurant signs up, opens the link from the mail catcher, starts its trial
// and lands in its workspace with the trial banner and the getting-started
// checklist. A look-alike of an existing restaurant is offered access or is
// provisioned with a reason (English, 390 px). A platform admin converts the
// trial in the console. Desktop and 390 px.
//
// With E2E_SCREENSHOTS=1 the steps are also saved under
// docs/implementation/screenshots/b28a/ for the product owner's sign-off.

const env = readEnvironment();
const SHOTS = process.env.E2E_SCREENSHOTS === '1';
const OUT = resolve(ROOT, 'docs/implementation/screenshots/b28a');
const run = Date.now().toString(36);
let worker: number | undefined;
let demo: { name: string; town: string };
let firstRestaurant = '';

test.beforeAll(async () => {
  worker = startWorker(env);
  const [row] = await sql<{ name: string; town: string }>(
    env.ownerUrl,
    `SELECT o.name, l.town FROM organisation o
     JOIN LATERAL (SELECT town FROM location WHERE organisation_id = o.id ORDER BY created_at, id LIMIT 1) l ON true
     WHERE o.name = 'Demo Groep Noord'`,
  );
  demo = row!;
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
  return (await browser.newContext({ locale, viewport })).newPage();
}

/** The verification link of the newest email to an address, as a path. */
async function linkIn(address: string): Promise<string> {
  const text = await confirmationTo(address);
  const match = /https?:\/\/[^/\s]+(\/signup\/verify#id=[0-9a-f-]{36}&token=[A-Za-z0-9_-]+)/.exec(text);
  expect(match, 'verification link in the email').not.toBeNull();
  return match![1]!;
}

test('a restaurant signs up, opens the link and works in its 30-day trial with the checklist', async ({ browser }) => {
  const page = await visitor(browser, 'nl-NL');
  const email = `signup-${run}@e2e.invalid`;
  firstRestaurant = `Café Zonnig ${run}`;
  await page.goto('/login');
  await page.getByRole('link', { name: /Restaurant aanmelden/ }).click();
  await expect(page.getByRole('heading', { name: 'Registreer je restaurant', level: 1 })).toBeVisible();
  await page.getByLabel('Naam van het restaurant').fill(firstRestaurant);
  await page.getByLabel('Plaats').fill('Gouda');
  await page.getByLabel('Je naam').fill('Sanne de Vries');
  await page.getByLabel('E-mailadres').fill(email);
  await shot(page, '01-signup.desktop.nl');
  await page.getByRole('button', { name: 'Registreren' }).click();
  await expect(page.getByText(`Kijk in je inbox: we hebben een e-mail gestuurd naar ${email}.`)).toBeVisible();
  await shot(page, '02-check-inbox.desktop.nl');

  // Nothing exists before the link is used.
  const before = await sql<{ n: string }>(env.ownerUrl, 'SELECT count(*) AS n FROM organisation WHERE name = $1', [
    firstRestaurant,
  ]);
  expect(Number(before[0]!.n)).toBe(0);

  await page.goto(await linkIn(email));
  await expect(page).toHaveURL(/\/signup\/verify$/); // the token left the address bar
  await shot(page, '03-verify.desktop.nl');
  await page.getByRole('button', { name: 'Start mijn proefperiode' }).click();
  await expect(page).toHaveURL(/\/l\/[^/]+\/reservations/);
  // FEAT-024 P1: the trial shows as a badge in the top bar (prototype), the banner only after the trial.
  await expect(page.getByText('Proefperiode · nog 30 dagen')).toBeVisible();
  // FEAT-024 P10 (DR-161 ad): the prototype's banner over the five setup steps kept on the server.
  const checklist = page.getByRole('region', { name: 'Aan de slag' });
  await expect(checklist).toContainText(/Je bent er bijna — \d van de 5 stappen open/);
  await checklist.getByRole('button', { name: 'Aan de slag' }).click();
  await expect(page.getByRole('heading', { name: 'Reserveringen', level: 1 })).toBeVisible();
  await expect(page.getByText(/van 5 stappen afgerond/)).toBeVisible();
  await page.getByRole('button', { name: 'Boekingswidget koppelen: markeer als klaar' }).click();
  await expect(page.getByText(/Opgeslagen\. Nog \d stappen? te gaan\./)).toBeVisible();
  await page.reload();
  // Kept on the server, not in this browser.
  await expect(page.locator('.hmstep').filter({ hasText: 'Boekingswidget koppelen' })).toContainText('Klaar');
  await page.goBack();
  await shot(page, '04-workspace-trial.desktop.nl');

  // The verified owner can return using an emailed code, without a password.
  const later = await visitor(browser, 'nl-NL');
  await signInWithCode(later, email);
  await expect(later).toHaveURL(/\/l\/[^/]+\/reservations/);
});

test('a look-alike of an existing restaurant is offered access, or set up with a reason (English, 390 px)', async ({
  browser,
}) => {
  const page = await visitor(browser, 'en-GB', { width: 390, height: 844 });
  const email = `lookalike-${run}@e2e.invalid`;
  await page.goto('/signup');
  await chooseLanguage(page, 'English');
  await expect(page.getByRole('heading', { name: 'Register your restaurant', level: 1 })).toBeVisible();
  await page.getByLabel('Restaurant name').fill(demo.name);
  await page.getByLabel('Town').fill(demo.town);
  await page.getByLabel('Your name').fill('Joris Jansen');
  await page.getByLabel('Email address').fill(email);
  await shot(page, '05-signup.mobile.en');
  await page.getByRole('button', { name: 'Register' }).click();
  await expect(page.getByText(/Check your inbox/)).toBeVisible();

  await page.goto(await linkIn(email));
  await page.getByRole('button', { name: 'Start my trial' }).click();
  await expect(page.getByText(`We already know a restaurant like ${demo.name} in ${demo.town}.`)).toBeVisible();
  const matches = page.getByRole('list', { name: 'Similar restaurants' });
  await expect(matches).toContainText(demo.name);
  await shot(page, '06-duplicate-choice.mobile.en');
  const provision = page.getByRole('button', { name: 'Set up my restaurant' });
  await expect(provision).toBeDisabled();
  await page.getByLabel('How is your restaurant different?').fill('Same name, other street: Oudegracht 12');
  await provision.click();
  await expect(page).toHaveURL(/\/l\/[^/]+\/reservations/);
  // On a phone the top bar has no room for the trial badge: the banner says it (FEAT-024 P1).
  await expect(page.getByText('30 days left in your trial.')).toBeVisible();
  await shot(page, '07-workspace-trial.mobile.en');
});

test('a platform admin sees the trials with the sign-up reason and converts one after the password', async ({
  browser,
}) => {
  const admin: Person = {
    email: `platform-${run}@e2e.invalid`,
    name: 'Pieter Platform',
    password: randomBytes(15).toString('base64url'),
  };
  const [user] = await sql<{ id: string }>(
    env.ownerUrl,
    `INSERT INTO user_ (email, name, locale, email_verified_at) VALUES ($1, $2, 'nl', now()) RETURNING id`,
    [admin.email, admin.name],
  );
  await sql(env.ownerUrl, 'INSERT INTO password_credential (user_id, password_hash) VALUES ($1, $2)', [
    user!.id,
    await hash(admin.password, { algorithm: 2 }),
  ]);
  await sql(
    env.ownerUrl,
    `INSERT INTO platform_membership (user_id, role_id, reason, granted_at)
     SELECT $1, r.id, 'e2e', now() - interval '1 minute' FROM role r WHERE r.organisation_id IS NULL AND r.key = 'platform_admin'`,
    [user!.id],
  );
  const page = await visitor(browser, 'nl-NL');
  await signIn(page, admin);
  await expect(page).toHaveURL(/\/admin$/);
  const trials = page.getByRole('region', { name: 'Proefperiodes' });
  await expect(trials.getByRole('row').filter({ hasText: demo.name })).toContainText('Same name, other street');
  const row = trials.getByRole('row').filter({ hasText: firstRestaurant });
  await expect(row).toContainText('Proefperiode');
  await shot(page, '08-console-trials.desktop.nl');
  await row.getByRole('button', { name: 'Omzetten naar klant' }).click();
  const panel = page.getByRole('region', { name: 'Bevestig met je wachtwoord' });
  await panel.getByLabel('Wachtwoord').fill(admin.password);
  await panel.getByRole('button', { name: 'Bevestigen' }).click();
  await expect(page.getByText(`${firstRestaurant} is nu klant.`)).toBeVisible();
  await expect(trials.getByRole('row').filter({ hasText: firstRestaurant })).toHaveCount(0);
  await shot(page, '09-converted.desktop.nl');
});
