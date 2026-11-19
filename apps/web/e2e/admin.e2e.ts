import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { hash } from '@node-rs/argon2';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { signIn } from './support/actions';
import { type Person, readEnvironment, ROOT, sql } from './support/environment';

// Block B27a end to end, against the real api and database: the Guestit Admin
// console (ADM-001; decisions B4, B5; register DR-79). A platform admin lands
// in the console, creates an organisation that looks like an existing one
// (the warning names it; a reason creates it anyway, after the password), and
// sees every support access. A support user opens access to one organisation
// with a reason, works in its workspace, and ends the access. Desktop and 390 px.
//
// With E2E_SCREENSHOTS=1 the steps are also saved under
// docs/implementation/screenshots/b27a/ for the product owner's sign-off.

const env = readEnvironment();
const SHOTS = process.env.E2E_SCREENSHOTS === '1';
const OUT = resolve(ROOT, 'docs/implementation/screenshots/b27a');
const run = Date.now().toString(36);
const ARGON2ID = 2;
let admin: Person;
let support: Person;
let demo: { id: string; name: string; slug: string; town: string };

async function platformPerson(name: string, role: 'support' | 'platform_admin'): Promise<Person> {
  const person = {
    email: `${role}-${run}@e2e.invalid`,
    name,
    password: randomBytes(15).toString('base64url'),
  };
  const [user] = await sql<{ id: string }>(
    env.ownerUrl,
    `INSERT INTO user_ (email, name, locale, email_verified_at) VALUES ($1, $2, 'nl', now()) RETURNING id`,
    [person.email, person.name],
  );
  await sql(env.ownerUrl, 'INSERT INTO password_credential (user_id, password_hash) VALUES ($1, $2)', [
    user!.id,
    await hash(person.password, { algorithm: ARGON2ID }),
  ]);
  await sql(
    env.ownerUrl,
    `INSERT INTO platform_membership (user_id, role_id, reason, granted_at)
     SELECT $1, r.id, 'e2e', now() FROM role r WHERE r.organisation_id IS NULL AND r.key = $2`,
    [user!.id, role],
  );
  return person;
}

test.beforeAll(async () => {
  admin = await platformPerson('Pieter Platform', 'platform_admin');
  support = await platformPerson('Sanne Support', 'support');
  const [row] = await sql<{ id: string; name: string; slug: string; town: string }>(
    env.ownerUrl,
    `SELECT o.id, o.name, o.slug, l.town FROM organisation o
     JOIN LATERAL (SELECT town FROM location WHERE organisation_id = o.id ORDER BY created_at, id LIMIT 1) l ON true
     WHERE o.name = 'Demo Groep Noord'`,
  );
  demo = row!;
  if (SHOTS) mkdirSync(OUT, { recursive: true });
});

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  await page.waitForLoadState('networkidle');
  await page.screenshot({ path: resolve(OUT, `${name}.png`), fullPage: true, animations: 'disabled', caret: 'hide' });
}

async function confirmPassword(page: Page, person: Person) {
  const panel = page.getByRole('region', { name: 'Bevestig met je wachtwoord' });
  await expect(panel).toBeVisible();
  await panel.getByLabel('Wachtwoord').fill(person.password);
  await panel.getByRole('button', { name: 'Bevestigen' }).click();
}

async function openConsole(browser: Browser, person: Person, viewport = { width: 1280, height: 900 }) {
  const page = await (await browser.newContext({ locale: 'nl-NL', viewport })).newPage();
  await signIn(page, person);
  // A Guestit user without a restaurant membership lands in the console.
  await expect(page).toHaveURL(/\/admin$/);
  return page;
}

test('a platform admin creates an organisation that looks like an existing one, with a reason', async ({ browser }) => {
  const page = await openConsole(browser, admin);
  const table = page.getByRole('table', { name: 'Organisaties' });
  await expect(table.getByRole('row').filter({ hasText: demo.name })).toBeVisible();
  await shot(page, '01-organisations.desktop.nl');

  await page.getByRole('button', { name: 'Nieuwe organisatie' }).click();
  await page.getByLabel(/^Naam\*?$/).fill(demo.name);
  await page.getByLabel(/^Organisatiecode/).fill(`e2e-${run}`);
  await page.getByLabel(/^Openbaar reserveringsadres/).fill(`e2e-${run}`);
  await page.getByLabel(/^Plaats/).fill(demo.town);
  await page.getByLabel(/^E-mailadres van de eigenaar/).fill(`owner-${run}@e2e.invalid`);
  await page.getByRole('button', { name: 'Organisatie aanmaken' }).click();
  await confirmPassword(page, admin);

  const warning = page.getByRole('alert').filter({ hasText: 'Dit lijkt op een bestaande organisatie' });
  await expect(warning).toContainText(demo.name);
  await expect(warning).toContainText('dezelfde naam in dezelfde plaats');
  await shot(page, '02-duplicate-warning.desktop.nl');
  const anyway = page.getByRole('button', { name: 'Toch aanmaken' });
  await expect(anyway).toBeDisabled();
  await page
    .getByLabel(/^Reden om toch aan te maken/)
    .fill('Tweede bedrijf met dezelfde naam, telefonisch gecontroleerd');
  await anyway.click();
  await expect(page.getByText(`${demo.name} is aangemaakt; owner-${run}@e2e.invalid is uitgenodigd.`)).toBeVisible();
  await expect(table.getByRole('row').filter({ hasText: `e2e-${run}` })).toContainText('Uitgenodigd');

  const [event] = await sql<{ reason: string; actor_type: string }>(
    env.ownerUrl,
    `SELECT a.reason, a.actor_type FROM audit_event a JOIN organisation o ON o.id = a.organisation_id
     WHERE o.slug = $1 AND a.action = 'organisation.created'`,
    [`e2e-${run}`],
  );
  expect(event).toEqual({ reason: 'Tweede bedrijf met dezelfde naam, telefonisch gecontroleerd', actor_type: 'staff' });
  await page.context().close();
});

test('a support user opens access with a reason, works in the workspace and ends it', async ({ browser }) => {
  const page = await openConsole(browser, support);
  // No create button for support.
  await expect(page.getByRole('button', { name: 'Nieuwe organisatie' })).toHaveCount(0);
  await page
    .getByRole('table', { name: 'Organisaties' })
    .getByRole('row')
    .filter({ hasText: demo.slug })
    .getByRole('link', { name: 'Supporttoegang' })
    .click();
  await expect(page).toHaveURL(/\/admin\/support\?organisation=/);
  await expect(page.getByRole('combobox', { name: /^Organisatie/ })).toHaveValue(demo.id);
  const open = page.getByRole('button', { name: 'Toegang openen' });
  await page.getByLabel(/^Reden/).fill('Gast vindt reservering niet, ticket 4711');
  await page.getByLabel('Duur').selectOption('120');
  await shot(page, '03-support-open.desktop.nl');
  await open.click();
  await confirmPassword(page, support);
  await expect(page.getByText(`Supporttoegang tot ${demo.name} is open.`)).toBeVisible();
  const mine = page.getByRole('table', { name: 'Mijn supporttoegang' });
  await expect(mine.getByRole('row').filter({ hasText: demo.name })).toContainText('Actief');
  await shot(page, '04-support-live.desktop.nl');

  // The workspace now lists the organisation's locations; support reads the reservations.
  await mine.getByRole('link', { name: 'Naar de werkplek' }).click();
  await expect(page).toHaveURL(/\/select-location$/);
  await page
    .getByRole('link', { name: /Utrecht/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/l\/[^/]+\/reservations/);
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('navigation', { name: 'Hoofdmenu' })).toBeVisible();
  await expect(page.getByText('Bezig met laden…')).toHaveCount(0);
  await shot(page, '05-support-workspace.desktop.nl');

  await page.goto('/admin/support');
  await mine.getByRole('button', { name: 'Nu beëindigen' }).click();
  await expect(page.getByText(`Supporttoegang tot ${demo.name} is beëindigd.`)).toBeVisible();
  await expect(mine.getByRole('row').filter({ hasText: demo.name }).first()).toContainText('Beëindigd');

  const events = await sql<{ action: string; actor_scope: string | null }>(
    env.ownerUrl,
    `SELECT a.action, a.actor_scope FROM audit_event a JOIN user_ u ON u.id = a.actor_id
     WHERE u.email = $1 AND a.action LIKE 'support.access_%' ORDER BY a.occurred_at`,
    [support.email],
  );
  expect(events.map((e) => e.action)).toEqual(['support.access_opened', 'support.access_ended']);
  await page.context().close();

  // The platform admin sees it among all support access.
  const adminPage = await openConsole(browser, admin);
  await adminPage.getByRole('link', { name: 'Supporttoegang' }).first().click();
  const all = adminPage.getByRole('table', { name: 'Alle supporttoegang' });
  await expect(all.getByRole('row').filter({ hasText: 'Sanne Support' }).first()).toContainText('Beëindigd');
  await shot(adminPage, '06-support-all.desktop.nl');
  await adminPage.context().close();
});

test('at 390 px the console fits; in English too', async ({ browser }) => {
  const page = await openConsole(browser, support, { width: 390, height: 844 });
  await page.goto('/admin/support');
  await expect(page.getByRole('heading', { name: 'Supporttoegang', level: 1 })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await shot(page, '07-support.phone.nl');
  // Wait for the choice to be saved before reloading (block B26, DR-111 k): a reload during the save came back Dutch.
  const saved = page.waitForResponse((res) => res.url().endsWith('/auth/locale') && res.request().method() === 'PUT');
  await page.getByRole('button', { name: 'English' }).click();
  expect((await saved).ok()).toBe(true);
  await expect(page.getByRole('heading', { name: 'Support access', level: 1 })).toBeVisible();
  await shot(page, '08-support.phone.en');
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Organisations', level: 1 })).toBeVisible();
  await shot(page, '09-organisations.phone.en');
  await page.context().close();
});
