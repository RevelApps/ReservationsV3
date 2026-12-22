import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { signIn } from './support/actions';
import { readEnvironment, sql } from './support/environment';

// FEAT-021 part (a) end to end, against the real api and database (Chromium,
// built app):
// - AC-1: a change shows in the preview at once and survives a reload as draft;
// - AC-2: the guest page does not change until Publish, and does after it;
// - AC-3: Restore returns the draft to the published design;
// - AC-6: from 761 px editor and preview scroll on their own; on a phone the
//   editor is not offered;
// - AC-8: publish and restore are in the audit log;
// - item 3: the preview is the real booking page and books nothing.

const env = readEnvironment();
const UTRECHT = env.locations.utrecht;
const SHOTS = process.env.E2E_SCREENSHOTS === '1';
const OUT = resolve(import.meta.dirname, '../test-results/feat-021');
const EMAIL = `preview-${Date.now().toString(36)}@example.nl`;
let slug = '';

let since = '';
const reset = () => sql(env.ownerUrl, `DELETE FROM widget_design WHERE location_id = $1`, [UTRECHT]);

test.beforeAll(async () => {
  if (SHOTS) mkdirSync(OUT, { recursive: true });
  await reset();
  // Other suites publish designs for this location too (FEAT-022's e2e): the audit check counts only this file's.
  since = (await sql<{ now: string }>(env.ownerUrl, `SELECT now()::text AS now`))[0]!.now;
  const rows = await sql<{ public_slug: string }>(env.ownerUrl, `SELECT public_slug FROM location WHERE id = $1`, [
    UTRECHT,
  ]);
  slug = rows[0]!.public_slug;
});
// The other suites' booking page goes back to the default design.
test.afterAll(reset);

async function open(browser: Browser, viewport = { width: 1280, height: 800 }) {
  const page = await (await browser.newContext({ locale: 'nl-NL', viewport })).newPage();
  await signIn(page, env.people.manager);
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto(`/l/${UTRECHT}/settings/wed`);
  return page;
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  await page.screenshot({ path: resolve(OUT, `${name}.png`), animations: 'disabled', caret: 'hide' });
}

const previewShell = (page: Page) => page.locator('.wde-preview .pub');
const status = (page: Page) => page.locator('.wde-status');

test('draft, publish and restore: the guest page changes only after Publish (AC-1, AC-2, AC-3, AC-8)', async ({
  browser,
}) => {
  const page = await open(browser);
  await expect(status(page)).toHaveText('Standaardontwerp · nog nooit gepubliceerd');
  await expect(previewShell(page)).toHaveAttribute('data-layout', 'compact');
  await shot(page, 'editor-1280');

  // AC-1: the preview follows at once (no round trip), then the draft is saved.
  await page.getByRole('button', { name: 'Sfeerbanner' }).click();
  expect(await previewShell(page).getAttribute('data-layout')).toBe('banner');
  await expect(status(page)).toHaveText('Concept opgeslagen · nog niet gepubliceerd');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Sfeerbanner' })).toHaveAttribute('aria-pressed', 'true');
  await expect(status(page)).toHaveText('Concept opgeslagen · nog niet gepubliceerd');

  // AC-2: guests still see the default design.
  const guest = await (await browser.newContext({ locale: 'nl-NL' })).newPage();
  await guest.goto(`/book/${slug}`);
  await expect(guest.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(guest.locator('.pub')).toHaveAttribute('data-layout', 'compact');
  // FEAT-024: the atmosphere banner is the photo band at the top of the widget (empty: the accent colour).
  await expect(guest.locator('.pub-top')).toHaveCount(0);

  await page.getByRole('button', { name: 'Publiceren' }).click();
  await expect(status(page)).toHaveText(/^Gepubliceerd /);
  await guest.reload();
  await expect(guest.locator('.pub')).toHaveAttribute('data-layout', 'banner');
  await expect(guest.locator('.pub-top')).toBeVisible();

  // AC-3: a new change, then Restore returns the draft to what guests see.
  await page.getByRole('button', { name: 'Compact' }).click();
  await expect(status(page)).toHaveText('Concept opgeslagen · nog niet gepubliceerd');
  // FEAT-024 (DR-161 ao): Restore sits under "More settings", as in the prototype.
  await page.getByRole('button', { name: 'Meer instellingen' }).click();
  await page.getByRole('button', { name: 'Terug naar gepubliceerde versie' }).click();
  await page.getByRole('button', { name: 'Ja, herstellen' }).click();
  await expect(page.getByRole('button', { name: 'Sfeerbanner' })).toHaveAttribute('aria-pressed', 'true');
  await expect(status(page)).toHaveText(/^Gepubliceerd /);
  await expect(previewShell(page)).toHaveAttribute('data-layout', 'banner');
  await guest.reload();
  await expect(guest.locator('.pub')).toHaveAttribute('data-layout', 'banner');

  // AC-8: both are in the audit log, with the design before and after.
  const audit = await sql<{ action: string; before: { design: { layout: string } } }>(
    env.ownerUrl,
    `SELECT action, before_json AS before FROM audit_event
      WHERE location_id = $1 AND action IN ('widget.published', 'widget.restored') AND occurred_at >= $2::timestamptz
      ORDER BY occurred_at`,
    [UTRECHT, since],
  );
  expect(audit.map((a) => a.action)).toEqual(['widget.published', 'widget.restored']);
  expect(audit[0]!.before.design.layout).toBe('compact');
  expect(audit[1]!.before.design.layout).toBe('compact');
});

test('the preview is the real booking page and books nothing (item 3)', async ({ browser }) => {
  const page = await open(browser);
  const preview = page.getByRole('region', { name: 'Voorbeeld' });
  await expect(preview.getByRole('note')).toHaveText('Voorbeeld — er wordt niets geboekt of verstuurd.');
  await preview.getByRole('group', { name: 'Beschikbare tijden' }).getByRole('button').first().click();
  const next = preview.getByRole('button', { name: 'Verder' });
  await expect(next).toBeEnabled();
  await next.click();
  await expect(preview.getByRole('heading', { name: 'Je gegevens', level: 1 })).toBeVisible();
  await preview.getByLabel('Naam').fill('Voorbeeld Gast');
  await preview.getByLabel('E-mailadres').fill(EMAIL);
  const phone = preview.getByLabel('Mobiel nummer');
  if (await phone.count()) await phone.fill('0612345678');
  await preview.getByRole('button', { name: /^Reserveren$|aanvraag/i }).click();
  await expect(preview.getByRole('heading', { level: 1 })).toHaveText(/staat klaar|aanvraag is binnen/i);
  const found = await sql<{ n: string }>(env.ownerUrl, `SELECT count(*) AS n FROM guest WHERE email = $1`, [EMAIL]);
  expect(Number(found[0]!.n)).toBe(0);
  const holds = await sql<{ n: string }>(
    env.ownerUrl,
    `SELECT count(*) AS n FROM audit_event WHERE location_id = $1 AND action LIKE 'hold.%' AND occurred_at > now() - interval '1 minute'`,
    [UTRECHT],
  );
  expect(Number(holds[0]!.n)).toBe(0);
});

test('editor and preview scroll on their own from 761 px; a phone gets no editor (AC-6)', async ({ browser }) => {
  for (const width of [1280, 800]) {
    const page = await open(browser, { width, height: 720 });
    await expect(previewShell(page)).toBeVisible();
    await page.getByRole('tab', { name: 'Huisstijl' }).click();
    // The editor's controls scroll; the bar (Publish) and the tabs stay in view.
    const edit = page.locator('.wde-edit');
    const previewBox = await page.locator('.wde-preview').boundingBox();
    const scrollable = await edit.evaluate((el) => el.scrollHeight > el.clientHeight);
    expect(scrollable, `the Branding tab is longer than the screen at ${width}`).toBe(true);
    await edit.evaluate((el) => el.scrollTo(0, el.scrollHeight));
    expect(await edit.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    // The page itself does not move: the preview stays where it was, fully in view.
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    expect(await page.locator('.wde-preview').boundingBox()).toEqual(previewBox);
    expect(previewBox!.y + previewBox!.height).toBeLessThanOrEqual(720);
    await expect(page.getByRole('button', { name: 'Publiceren' })).toBeInViewport();
    await expect(page.getByRole('tab', { name: 'Huisstijl' })).toBeInViewport();
    // The preview scrolls inside its own frame.
    const device = page.locator('.wde-device');
    await expect(device.getByRole('button', { name: /^(Verder|Kies een tijd)/ })).toBeVisible();
    await shot(page, `branding-${width}`);
    await page.context().close();
  }

  // A phone (FEAT-017) is not offered Settings at all: the link opens Today.
  const phone = await open(browser, { width: 390, height: 844 });
  await expect(phone.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(phone.locator('.wde')).toHaveCount(0);
  await shot(phone, 'phone-390');
  await phone.context().close();
  // Between a phone and 761 px the screen says the editor needs more room.
  const narrow = await open(browser, { width: 700, height: 900 });
  await expect(narrow.getByRole('note').filter({ hasText: 'groter scherm' })).toBeVisible();
  await expect(narrow.locator('.wde-edit')).toBeHidden();
  await expect(narrow.locator('.wde-preview')).toBeHidden();
  await shot(narrow, 'narrow-700');
});
