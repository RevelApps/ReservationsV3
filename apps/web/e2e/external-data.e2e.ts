import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { hash } from '@node-rs/argon2';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { signIn } from './support/actions';
import { type Person, readEnvironment, ROOT, sql, startWorker, stopWorker } from './support/environment';

// Block B34 end to end, against the real api, worker and database with the
// simulated restaurant data system (EXT-001..003, ADM-002; registers DR-02,
// DR-98). A platform admin searches the restaurant system, creates an
// organisation from a record after the password (the link is verified at
// once), the worker synchronises the restaurant details, products and
// revenue, and the console shows the synchronisation status. The organisation's
// admin sees name, address and phone read-only, with the VAT and Chamber of
// Commerce numbers. Desktop and 390 px, Dutch and English.
//
// With E2E_SCREENSHOTS=1 the steps are also saved under
// docs/implementation/screenshots/b34/ for the product owner's sign-off.

const env = readEnvironment();
const SHOTS = process.env.E2E_SCREENSHOTS === '1';
const OUT = resolve(ROOT, 'docs/implementation/screenshots/b34');
const run = Date.now().toString(36);
const ARGON2ID = 2;
const SLUG = `zon-${run}`;
let admin: Person;
let worker: number;

async function person(prefix: string, name: string): Promise<{ person: Person; id: string }> {
  const p = { email: `${prefix}-${run}@e2e.invalid`, name, password: randomBytes(15).toString('base64url') };
  const [user] = await sql<{ id: string }>(
    env.ownerUrl,
    `INSERT INTO user_ (email, name, locale, email_verified_at) VALUES ($1, $2, 'nl', now()) RETURNING id`,
    [p.email, p.name],
  );
  await sql(env.ownerUrl, 'INSERT INTO password_credential (user_id, password_hash) VALUES ($1, $2)', [
    user!.id,
    await hash(p.password, { algorithm: ARGON2ID }),
  ]);
  return { person: p, id: user!.id };
}

test.beforeAll(async () => {
  const created = await person('external', 'Pieter Platform');
  admin = created.person;
  await sql(
    env.ownerUrl,
    `INSERT INTO platform_membership (user_id, role_id, reason, granted_at)
     SELECT $1, r.id, 'e2e', now() FROM role r WHERE r.organisation_id IS NULL AND r.key = 'platform_admin'`,
    [created.id],
  );
  worker = startWorker(env);
  if (SHOTS) mkdirSync(OUT, { recursive: true });
});

test.afterAll(() => stopWorker(worker));

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  await page.waitForLoadState('networkidle');
  await page.screenshot({ path: resolve(OUT, `${name}.png`), fullPage: true, animations: 'disabled', caret: 'hide' });
}

async function openConsole(browser: Browser, viewport = { width: 1280, height: 900 }, locale = 'nl-NL') {
  const page = await (await browser.newContext({ locale, viewport })).newPage();
  await signIn(page, admin);
  await expect(page).toHaveURL(/\/admin$/);
  return page;
}

const runs = async (locationId: string) =>
  sql<{ kind: string; status: string }>(
    env.ownerUrl,
    `SELECT r.kind, r.status FROM external_sync_run r
     JOIN external_restaurant_link l ON l.id = r.link_id WHERE l.location_id = $1 ORDER BY r.kind`,
    [locationId],
  );

let locationId: string;
let organisationId: string;

test('a platform admin creates an organisation from the restaurant system; the worker synchronises it', async ({
  browser,
}) => {
  const page = await openConsole(browser);
  await page.getByRole('button', { name: 'Uit restaurantsysteem' }).click();
  const form = page.getByLabel('Nieuwe organisatie uit het restaurantsysteem');
  await form.getByLabel(/^Naam, plaats of nummer/).fill('Utrecht');
  await form.getByRole('button', { name: /Zoeken/ }).click();
  const results = form.getByRole('list', { name: 'Gevonden restaurants' });
  await results.getByRole('button', { name: /Brasserie De Zon/ }).click();
  await expect(form).toContainText('NL001234567B01');
  await expect(form).toContainText('30123456');
  await form.getByLabel(/^Organisatiecode/).fill(SLUG);
  await form.getByLabel(/^Openbaar reserveringsadres/).fill(SLUG);
  await form.getByLabel(/^E-mailadres van de eigenaar/).fill(`eigenaar-${run}@e2e.invalid`);
  await shot(page, '01-from-record.desktop.nl');
  await form.getByRole('button', { name: 'Organisatie aanmaken' }).click();
  const panel = page.getByRole('region', { name: 'Bevestig met je wachtwoord' });
  await panel.getByLabel('Wachtwoord').fill(admin.password);
  await panel.getByRole('button', { name: 'Bevestigen' }).click();
  await expect(page.getByText(/Brasserie De Zon is aangemaakt en gekoppeld/)).toBeVisible();

  const [row] = await sql<{ organisation_id: string; location_id: string; status: string; vat_number: string }>(
    env.ownerUrl,
    `SELECT l.organisation_id, l.location_id, l.status, loc.vat_number
     FROM external_restaurant_link l JOIN location loc ON loc.id = l.location_id
     JOIN organisation o ON o.id = l.organisation_id
     WHERE o.slug = $1`,
    [SLUG],
  );
  expect(row).toMatchObject({ status: 'verified', vat_number: 'NL001234567B01' });
  locationId = row!.location_id;
  organisationId = row!.organisation_id;

  // The worker picks up the sync enqueued with the onboarding.
  await expect
    .poll(async () => (await runs(locationId)).map((r) => `${r.kind}:${r.status}`), { timeout: 60_000 })
    .toEqual(['products:succeeded', 'reference:succeeded', 'revenue:succeeded']);
  const [counts] = await sql<{ products: number; revenue: number }>(
    env.ownerUrl,
    `SELECT (SELECT count(*)::int FROM external_product WHERE location_id = $1) AS products,
            (SELECT count(*)::int FROM revenue_record WHERE location_id = $1) AS revenue`,
    [locationId],
  );
  expect(counts!.products).toBe(7);
  expect(counts!.revenue).toBeGreaterThan(0);

  await page
    .getByRole('navigation', { name: 'Guestit Beheer' })
    .getByRole('link', { name: 'Restaurantkoppelingen' })
    .click();
  await expect(page.getByTestId('sync-switch')).toContainText('elk uur gesynchroniseerd');
  const card = page.getByRole('article', { name: 'Brasserie De Zon · Brasserie De Zon' });
  const sync = card.getByRole('region', { name: 'Synchronisatie' });
  await expect(sync.getByTestId('sync-state')).toHaveText('Gesynchroniseerd');
  await expect(sync).toContainText(`7 producten · ${counts!.revenue} omzetregels`);
  await expect(page.getByText(/Brasserie De Zon is aangemaakt en gekoppeld/)).toBeHidden({ timeout: 10_000 });
  await card.scrollIntoViewIfNeeded();
  await shot(page, '02-sync-status.desktop.nl');
  await page.context().close();

  // English and 390 px.
  const en = await openConsole(browser, { width: 390, height: 844 }, 'en-GB');
  await en.goto('/admin/links');
  const enCard = en.getByRole('article', { name: 'Brasserie De Zon · Brasserie De Zon' });
  await enCard.scrollIntoViewIfNeeded();
  await shot(en, '03-sync-status.phone');
  expect(await en.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await en.context().close();
});

test('the organisation admin sees the details from the restaurant system read-only', async ({ browser }) => {
  test.skip(!locationId, 'needs the organisation of the first test');
  const orgAdmin = await person('zon-admin', 'Olga Organisatie');
  await sql(
    env.ownerUrl,
    `INSERT INTO membership (user_id, organisation_id, location_id, role_id, status, accepted_at)
     SELECT $1, $2, NULL, r.id, 'active', now() FROM role r WHERE r.organisation_id IS NULL AND r.key = 'organisation_admin'`,
    [orgAdmin.id, organisationId],
  );
  const page = await (await browser.newContext({ locale: 'nl-NL', viewport: { width: 1280, height: 900 } })).newPage();
  await signIn(page, orgAdmin.person);
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto(`/l/${locationId}/settings/general`);
  await expect(page.getByTestId('externally-owned')).toContainText('komen uit het restaurantsysteem');
  for (const label of [/^Naam/, /^Telefoon/, /^Adres/, /^Postcode/, /^Plaats/]) {
    await expect(page.getByLabel(label).first()).toBeDisabled();
  }
  await expect(page.getByLabel(/^Naam/).first()).toHaveValue('Brasserie De Zon');
  await expect(page.getByText('NL001234567B01')).toBeVisible();
  await expect(page.getByLabel(/^E-mail/).first()).toBeEnabled();
  await shot(page, '04-settings-read-only.desktop.nl');
  await page.context().close();
});
