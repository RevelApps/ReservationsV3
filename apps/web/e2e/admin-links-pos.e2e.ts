import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { hash } from '@node-rs/argon2';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { signIn } from './support/actions';
import { type Person, readEnvironment, ROOT, sql } from './support/environment';

// Block B27b end to end, against the real api and database: restaurant links,
// POS connection records and the trial frame of the Guestit Admin console
// (ADM-002, ADM-003; decisions B6, T9; register DR-79 c, d). A platform admin
// sees the trial panel (empty; wired in block B28a), proposes a link
// entered by hand, compares both records side by side and verifies it after
// the password, then records a POS connection for a restaurant and removes it.
// Everything is audited. Desktop and 390 px, Dutch and English.
//
// With E2E_SCREENSHOTS=1 the steps are also saved under
// docs/implementation/screenshots/b27b/ for the product owner's sign-off.

const env = readEnvironment();
const SHOTS = process.env.E2E_SCREENSHOTS === '1';
const OUT = resolve(ROOT, 'docs/implementation/screenshots/b27b');
const run = Date.now().toString(36);
const ARGON2ID = 2;
let admin: Person;
let target: { organisationId: string; organisation: string; locationId: string; location: string; town: string };

async function platformPerson(name: string): Promise<Person> {
  const person = { email: `links-${run}@e2e.invalid`, name, password: randomBytes(15).toString('base64url') };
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
     SELECT $1, r.id, 'e2e', now() FROM role r WHERE r.organisation_id IS NULL AND r.key = 'platform_admin'`,
    [user!.id],
  );
  return person;
}

test.beforeAll(async () => {
  admin = await platformPerson('Pieter Platform');
  // Utrecht of the seeded demo organisation (the oldest one of that name).
  const [row] = await sql<{
    organisation_id: string;
    organisation: string;
    location_id: string;
    location: string;
    town: string;
  }>(
    env.ownerUrl,
    `SELECT o.id AS organisation_id, o.name AS organisation, l.id AS location_id, l.name AS location, l.town
     FROM location l JOIN organisation o ON o.id = l.organisation_id
     WHERE l.id = $1`,
    [env.locations.utrecht],
  );
  target = {
    organisationId: row!.organisation_id,
    organisation: row!.organisation,
    locationId: row!.location_id,
    location: row!.location,
    town: row!.town,
  };
  if (SHOTS) mkdirSync(OUT, { recursive: true });
});

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  await page.waitForLoadState('networkidle');
  await page.screenshot({ path: resolve(OUT, `${name}.png`), fullPage: true, animations: 'disabled', caret: 'hide' });
}

async function confirmPassword(page: Page) {
  const panel = page.getByRole('region', { name: 'Bevestig met je wachtwoord' });
  await expect(panel).toBeVisible();
  await panel.getByLabel('Wachtwoord').fill(admin.password);
  await panel.getByRole('button', { name: 'Bevestigen' }).click();
}

async function openConsole(browser: Browser, viewport = { width: 1280, height: 900 }) {
  const page = await (await browser.newContext({ locale: 'nl-NL', viewport })).newPage();
  await signIn(page, admin);
  await expect(page).toHaveURL(/\/admin$/);
  return page;
}

const audited = async (action: string) =>
  (
    await sql<{ n: number }>(
      env.ownerUrl,
      `SELECT count(*)::int AS n FROM audit_event a JOIN user_ u ON u.id = a.actor_id
       WHERE u.email = $1 AND a.action = $2`,
      [admin.email, action],
    )
  )[0]!.n;

test('the trial panel shows; a link is proposed, compared side by side and verified', async ({ browser }) => {
  const page = await openConsole(browser);
  const trial = page.getByRole('region', { name: 'Proefperiodes' });
  // Block B28a wired the panel: with no trial yet it says so and offers nothing to convert (signup.e2e.ts converts one).
  await expect(trial).toContainText('Geen organisatie zit in een proefperiode.');
  await expect(trial.getByRole('button', { name: 'Omzetten naar klant' })).toHaveCount(0);
  await shot(page, '01-organisations-trial.desktop.nl');

  await page
    .getByRole('navigation', { name: 'Guestit Beheer' })
    .getByRole('link', { name: 'Restaurantkoppelingen' })
    .click();
  await expect(page.getByRole('heading', { name: 'Restaurantkoppelingen', level: 1 })).toBeVisible();
  await page.getByLabel(/^Vestiging/).selectOption(target.locationId);
  await page.getByLabel(/^ID van het externe record/).fill(`ext-${run}`);
  await page.getByLabel(/^Naam in het externe systeem/).fill(`${target.location} (extern)`);
  await page.getByLabel(/^Plaats in het externe systeem/).fill(target.town);
  await page.getByLabel(/^Adres in het externe systeem/).fill('Oudegracht 12');
  await page.getByRole('button', { name: 'Koppeling voorstellen' }).click();
  await confirmPassword(page);
  await expect(page.getByText('Koppeling voorgesteld. Vergelijk en verifieer hieronder.')).toBeVisible();

  const card = page.getByRole('article', { name: `${target.location} · ${target.location} (extern)` });
  await expect(card.getByRole('region', { name: 'Guestit' })).toContainText(target.town);
  await expect(card.getByRole('region', { name: 'Extern record' })).toContainText(`ext-${run}`);
  await expect(card).toContainText('Te verifiëren');
  await expect(page.getByText('Koppeling voorgesteld. Vergelijk en verifieer hieronder.')).toBeHidden({
    timeout: 10_000,
  });
  await card.scrollIntoViewIfNeeded();
  await shot(page, '02-link-side-by-side.desktop.nl');
  await card.getByRole('button', { name: /Verifiëren/ }).click();
  await expect(card).toContainText('Geverifieerd');
  await card.scrollIntoViewIfNeeded();
  await shot(page, '03-link-verified.desktop.nl');

  const [link] = await sql<{ status: string }>(
    env.ownerUrl,
    'SELECT status FROM external_restaurant_link WHERE external_restaurant_id = $1',
    [`ext-${run}`],
  );
  expect(link).toEqual({ status: 'verified' });
  expect(await audited('externallink.proposed')).toBe(1);
  expect(await audited('externallink.verified')).toBe(1);
  await page.context().close();
});

test('a POS connection is recorded for a restaurant and removed; no credentials', async ({ browser }) => {
  const page = await openConsole(browser);
  await page
    .getByRole('navigation', { name: 'Guestit Beheer' })
    .getByRole('link', { name: 'Kassakoppelingen' })
    .click();
  await expect(page.getByRole('heading', { name: 'Kassakoppelingen', level: 1 })).toBeVisible();
  // Since block B35 the restaurant issues the secret; the console never shows one (DR-99 b).
  await expect(page.getByRole('note')).toContainText('de console toont nooit een geheim');
  await page.getByLabel(/^Vestiging/).selectOption(target.locationId);
  await page.getByLabel(/^Kassaleverancier/).fill(`Kassa ${run}`);
  await page.getByRole('button', { name: 'Koppeling vastleggen' }).click();
  await confirmPassword(page);
  const table = page.getByRole('table', { name: 'Kassakoppelingen' });
  const row = table.getByRole('row').filter({ hasText: `Kassa ${run}` });
  await expect(row).toContainText('Wacht op leverancier');
  await expect(row).toContainText('Guestit');
  await shot(page, '04-pos-recorded.desktop.nl');
  await row.getByRole('button', { name: `Kassa ${run} bij ${target.location} verwijderen` }).click();
  await expect(row).toContainText('Verwijderd');

  const [record] = await sql<{ status: string; mode: string }>(
    env.ownerUrl,
    'SELECT status, mode FROM pos_connection WHERE provider = $1',
    [`Kassa ${run}`],
  );
  expect(record).toEqual({ status: 'removed', mode: 'admin_managed' });
  expect(await audited('integration.pos_connection_created')).toBe(1);
  expect(await audited('integration.pos_connection_removed')).toBe(1);
  await page.context().close();
});

test('at 390 px the link and POS pages fit; in English too', async ({ browser }) => {
  const page = await openConsole(browser, { width: 390, height: 844 });
  await page.goto('/admin/links');
  await expect(page.getByRole('heading', { name: 'Restaurantkoppelingen', level: 1 })).toBeVisible();
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(await overflow()).toBeLessThanOrEqual(0);
  await shot(page, '05-links.phone.nl');
  await page.goto('/admin/pos');
  await expect(page.getByRole('heading', { name: 'Kassakoppelingen', level: 1 })).toBeVisible();
  expect(await overflow()).toBeLessThanOrEqual(0);
  // Wait for the choice to be saved before reloading (block B26, DR-111 k): a reload during the save came back Dutch.
  const saved = page.waitForResponse((res) => res.url().endsWith('/auth/locale') && res.request().method() === 'PUT');
  await page.getByRole('button', { name: 'English' }).click();
  expect((await saved).ok()).toBe(true);
  await expect(page.getByRole('heading', { name: 'POS connections', level: 1 })).toBeVisible();
  await shot(page, '06-pos.phone.en');
  await page.goto('/admin/links');
  await expect(page.getByRole('heading', { name: 'Restaurant links', level: 1 })).toBeVisible();
  expect(await overflow()).toBeLessThanOrEqual(0);
  await page.context().close();
});
