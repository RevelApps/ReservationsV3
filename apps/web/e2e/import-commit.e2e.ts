import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { type Browser, expect, type Locator, type Page, test } from '@playwright/test';
import { signIn } from './support/actions';
import { readEnvironment, ROOT, startWorker, stopWorker } from './support/environment';

// Block B25 end to end, against the real api (which runs the commit and
// rollback jobs, DR-103 a), database and worker (AIMIG-010..013,
// IMPORT-006..009; ADR 0006). The organisation admin takes the synthetic
// export fixtures/resolution.csv through the dry run, starts the import and
// follows it to the result with the reconciliation; the imported
// reservations appear in the reservation list; the same file offered again
// asks for confirmation; the admin downloads the report and rolls the import
// back with a reason. Desktop and 390 px, Dutch and English.
//
// With E2E_SCREENSHOTS=1 the steps are also saved under
// docs/implementation/screenshots/b25/ for the product owner's sign-off.

const env = readEnvironment();
const SHOTS = process.env.E2E_SCREENSHOTS === '1';
const OUT = resolve(ROOT, 'docs/implementation/screenshots/b25');
const FIXTURE = resolve(ROOT, 'packages/backend/src/imports/fixtures/resolution.csv');
const { utrecht: UTRECHT } = env.locations;
let worker = 0;

const MAPPING: [string, string][] = [
  ['Nummer', 'reservation.externalId'],
  ['Datum', 'reservation.date'],
  ['Tijd', 'reservation.time'],
  ['Personen', 'reservation.partySize'],
  ['Naam', 'guest.name'],
  ['E-mail', 'guest.email'],
  ['Telefoon', 'guest.phone'],
  ['Status', 'reservation.status'],
  ['Tafel', 'reservation.areaOrTable'],
  ['Dieet', 'guest.dietary'],
];
const STATUS_VALUES: Record<string, string> = {
  Bevestigd: 'confirmed',
  Aanvraag: 'request',
  Geannuleerd: 'cancelled',
  Misschien: 'request',
};

test.beforeAll(() => {
  if (SHOTS) mkdirSync(OUT, { recursive: true });
  worker = startWorker(env);
});

test.afterAll(() => {
  stopWorker(worker);
});

async function shot(page: Page, name: string, part?: Locator) {
  if (!SHOTS) return;
  await page.waitForLoadState('networkidle');
  const options = { path: resolve(OUT, `${name}.png`), animations: 'disabled', caret: 'hide' } as const;
  if (!part) {
    await page.screenshot({ ...options, fullPage: true });
    return;
  }
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: size.width, height: 4000 });
  await part.screenshot(options);
  await page.setViewportSize(size);
}

async function open(browser: Browser, person = env.people.admin, viewport = { width: 1280, height: 900 }) {
  const page = await (await browser.newContext({ locale: 'nl-NL', viewport, acceptDownloads: true })).newPage();
  await signIn(page, person);
  await expect(page).not.toHaveURL(/\/login/);
  return page;
}

/** Upload the fixture, map it, map the status values and run the dry run until no row waits. */
async function readyForImport(page: Page, location: string) {
  await page.goto(`/l/${location}/settings/import`);
  await page.getByTestId('import-file').setInputFiles(FIXTURE);
  const detail = page.getByTestId('import-detail');
  await expect(detail.getByTestId('import-column')).toHaveCount(10, { timeout: 20_000 });
  for (const [column, field] of MAPPING) {
    await detail.getByRole('combobox', { name: `Veld voor kolom ${column}`, exact: true }).selectOption(field);
  }
  await detail.getByRole('button', { name: 'Koppeling opslaan' }).click();
  await expect(page.getByText('Koppeling opgeslagen.')).toBeVisible();
  const dry = detail.getByTestId('import-dryrun');
  await dry.getByRole('checkbox', { name: /Allergie- en dieetgegevens/ }).check();
  await dry.getByRole('button', { name: 'Proefimport starten' }).click();
  const preview = dry.getByTestId('import-preview');
  await expect(preview).toBeVisible({ timeout: 60_000 });

  const values = dry.getByTestId('import-values');
  if (await values.isVisible()) {
    for (const select of await values.getByRole('combobox').all()) {
      const label = (await select.getAttribute('aria-label')) ?? '';
      const value = Object.keys(STATUS_VALUES).find((word) => label.includes(`“${word}”`));
      if (value) await select.selectOption(STATUS_VALUES[value]!);
    }
    await values.getByRole('button', { name: 'Waarden opslaan' }).click();
    await expect(page.getByText('Waarden opgeslagen. Start de proefimport opnieuw.')).toBeVisible();
    await dry.getByRole('checkbox', { name: /Allergie- en dieetgegevens/ }).check();
    await dry.getByRole('button', { name: 'Proefimport starten' }).click();
    await expect(preview.getByRole('heading', { name: 'Voorbeeld (proefimport 2)' })).toBeVisible({
      timeout: 60_000,
    });
  }

  // Decide every row that waits: the double hour (the second one) and each guest group (a new guest).
  if (await preview.getByTestId('import-not-ready').isVisible()) {
    await preview.getByRole('button', { name: 'Alle uitzonderingen' }).first().click();
    const exceptions = dry.getByTestId('import-exceptions');
    for (const item of await exceptions.getByTestId('import-exception').all()) {
      const second = item.getByRole('radio', { name: /De tweede/ });
      if ((await second.count()) > 0 && !(await second.isChecked())) await second.check();
      const fresh = item.getByRole('radio', { name: 'Een nieuwe gast' });
      if ((await fresh.count()) > 0 && !(await fresh.isChecked())) await fresh.check();
    }
    await exceptions.getByRole('button', { name: /beslissing(en)? opslaan/ }).click();
    await expect(page.getByText('Beslissingen opgeslagen. Het voorbeeld is bijgewerkt.')).toBeVisible();
  }
  await expect(preview.getByTestId('import-ready')).toBeVisible();
  return detail;
}

test('the admin imports, sees the reconciliation, meets the duplicate file, downloads the report and rolls back', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const page = await open(browser);
  const detail = await readyForImport(page, UTRECHT);
  const commit = detail.getByTestId('import-commit');
  await expect(commit.getByRole('heading', { name: 'Importeren', exact: true })).toBeVisible();
  await expect(commit).toContainText('Gasten krijgen geen bericht');
  await shot(page, '01-ready-to-import', commit);

  // Start: the api's job writes the rows in batches; the screen follows until done.
  await commit.getByRole('button', { name: 'Import starten' }).click();
  const result = detail.getByTestId('import-result');
  await expect(result).toBeVisible({ timeout: 90_000 });
  await expect(result).toContainText('Import klaar');
  await expect(result.getByTestId('result-reservations')).not.toContainText(/^0$/);
  const recon = result.getByTestId('import-reconciliation');
  await expect(recon.getByRole('table')).toBeVisible();
  // The mapping and the dry run are fixed once imported.
  await expect(detail.getByTestId('import-dryrun')).toHaveCount(0);
  await expect(detail.getByRole('button', { name: 'Koppeling opslaan' })).toHaveCount(0);
  await shot(page, '02-result-and-reconciliation', detail);

  // The report: CSV with codes only.
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    result.getByRole('button', { name: 'Rapport downloaden (CSV)' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.csv$/);
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  const csv = Buffer.concat(chunks).toString('utf8');
  expect(csv).not.toContain('example.test');
  expect(csv).not.toContain('Anna');

  // 390 px: no sideways scrolling.
  await page.setViewportSize({ width: 390, height: 844 });
  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  expect(fits).toBe(true);
  await shot(page, '03-result-390px', detail);
  await page.setViewportSize({ width: 1280, height: 900 });

  // English.
  const toEnglish = page.getByRole('button', { name: 'English' }).first();
  if ((await toEnglish.getAttribute('aria-pressed')) !== 'true') await toEnglish.click();
  await expect(result).toContainText('Import finished');
  await expect(recon).toContainText('Check against the source file');
  await shot(page, '04-result-english', detail);
  await page.getByRole('button', { name: 'Nederlands' }).first().click();

  // The same file offered again: the server asks to confirm; the admin does not.
  const again = await readyForImport(page, UTRECHT);
  const second = again.getByTestId('import-commit');
  await second.getByRole('button', { name: 'Import starten' }).click();
  await expect(second.getByTestId('import-duplicate')).toContainText('Dit bestand is al eerder geïmporteerd');
  await shot(page, '05-duplicate-file', second);

  // Back to the imported job: roll back with a reason.
  await page.goto(`/l/${UTRECHT}/settings/import`);
  const imported = page.getByTestId('import-row').filter({ hasText: 'Geïmporteerd' });
  await imported.getByRole('button', { name: 'Openen' }).click();
  const done = page.getByTestId('import-result');
  await done.getByRole('button', { name: 'Terugdraaien' }).click();
  const form = done.getByTestId('import-rollback-form');
  await expect(form.getByRole('button', { name: 'Import terugdraaien' })).toBeDisabled();
  await form.getByLabel(/Reden/).fill('Verkeerd bestand geüpload');
  await shot(page, '06-rollback-reason', done);
  await form.getByRole('button', { name: 'Import terugdraaien' }).click();
  const rolled = page.getByTestId('import-rollback-result');
  await expect(rolled).toContainText('Teruggedraaid (', { timeout: 90_000 });
  await expect(rolled).toContainText('Reden: Verkeerd bestand geüpload');
  await expect(page.getByTestId('import-result').getByRole('button', { name: 'Terugdraaien' })).toHaveCount(0);
  await shot(page, '07-rolled-back', page.getByTestId('import-detail'));
  await page.context().close();
});

test('a Host does not see the import (import.execute)', async ({ browser }) => {
  const page = await open(browser, env.people.host);
  await page.goto(`/l/${UTRECHT}/settings/import`);
  await expect(page.getByTestId('import-commit')).toHaveCount(0);
  await expect(page.getByTestId('import-file')).toHaveCount(0);
  await page.context().close();
});
