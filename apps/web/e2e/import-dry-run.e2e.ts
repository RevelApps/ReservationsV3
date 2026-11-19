import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { type Browser, expect, type Locator, type Page, test } from '@playwright/test';
import { signIn } from './support/actions';
import { readEnvironment, ROOT, startWorker, stopWorker } from './support/environment';

// Block B24 end to end, against the real api, database and worker
// (AIMIG-005..009, IMPORT-003..005; DR-102). The organisation admin uploads
// the synthetic export fixtures/resolution.csv, maps it, and runs the dry run
// with allergy and dietary data permitted: the worker validates and plans
// every row, the screen shows the figures; the admin maps the unknown status
// values, runs again, and decides the time that occurs twice. A Location
// Manager may run a dry run but cannot permit dietary data. Desktop and
// 390 px, Dutch and English.
//
// With E2E_SCREENSHOTS=1 the steps are also saved under
// docs/implementation/screenshots/b24/ for the product owner's sign-off.

const env = readEnvironment();
const SHOTS = process.env.E2E_SCREENSHOTS === '1';
const OUT = resolve(ROOT, 'docs/implementation/screenshots/b24');
const FIXTURE = resolve(ROOT, 'packages/backend/src/imports/fixtures/resolution.csv');
const { amersfoort: AMERSFOORT, utrecht: UTRECHT } = env.locations;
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
  const page = await (await browser.newContext({ locale: 'nl-NL', viewport })).newPage();
  await signIn(page, person);
  await expect(page).not.toHaveURL(/\/login/);
  return page;
}

/** Upload the fixture and map every column; returns the job's detail card. */
async function uploadAndMap(page: Page, location: string) {
  await page.goto(`/l/${location}/settings/import`);
  await page.getByTestId('import-file').setInputFiles(FIXTURE);
  const detail = page.getByTestId('import-detail');
  await expect(detail.getByTestId('import-column')).toHaveCount(10, { timeout: 20_000 });
  for (const [column, field] of MAPPING) {
    await detail.getByRole('combobox', { name: `Veld voor kolom ${column}`, exact: true }).selectOption(field);
  }
  await detail.getByRole('button', { name: 'Koppeling opslaan' }).click();
  await expect(page.getByText('Koppeling opgeslagen.')).toBeVisible();
  return detail;
}

test('the admin runs the dry run, maps unknown values, runs again and decides a double hour', async ({ browser }) => {
  const page = await open(browser);
  const detail = await uploadAndMap(page, AMERSFOORT);
  const dry = detail.getByTestId('import-dryrun');
  await expect(dry.getByRole('heading', { name: 'Proefimport', exact: true })).toBeVisible();

  // The owner permits dietary data with a lawful basis.
  const dietary = dry.getByTestId('import-dietary');
  await dietary.getByRole('checkbox', { name: /Allergie- en dieetgegevens/ }).check();
  await expect(dietary.getByRole('radio', { name: 'De gasten gaven uitdrukkelijke toestemming' })).toBeChecked();
  await shot(page, '01-dry-run-options', dry);

  await dry.getByRole('button', { name: 'Proefimport starten' }).click();
  const preview = dry.getByTestId('import-preview');
  await expect(preview).toBeVisible({ timeout: 60_000 });
  await expect(preview.getByTestId('fig-rows-records')).toContainText('16');
  await expect(preview.getByTestId('import-dietary-state')).toContainText('worden geïmporteerd');

  // Status values without a mapping: choose what they mean, save, run again.
  const values = dry.getByTestId('import-values');
  await expect(values).toBeVisible();
  for (const select of await values.getByRole('combobox').all()) {
    const label = (await select.getAttribute('aria-label')) ?? '';
    const value = Object.keys(STATUS_VALUES).find((word) => label.includes(`“${word}”`));
    if (value) await select.selectOption(STATUS_VALUES[value]!);
  }
  await shot(page, '02-preview-and-values', dry);
  await values.getByRole('button', { name: 'Waarden opslaan' }).click();
  await expect(page.getByText('Waarden opgeslagen. Start de proefimport opnieuw.')).toBeVisible();
  await dietary.getByRole('checkbox', { name: /Allergie- en dieetgegevens/ }).check();
  await dry.getByRole('button', { name: 'Proefimport starten' }).click();
  await expect(preview.getByRole('heading', { name: 'Voorbeeld (proefimport 2)' })).toBeVisible({ timeout: 60_000 });
  await expect(dry.getByTestId('import-values')).toHaveCount(0);

  // The exceptions by cause; the time that occurs twice waits for a choice.
  await preview.getByTestId('cause-ambiguous_time').click();
  const exceptions = dry.getByTestId('import-exceptions');
  const night = exceptions.getByTestId('import-exception').filter({ hasText: 'Rij 7' });
  await expect(night).toBeVisible();
  await night.getByRole('radio', { name: /De tweede 02:30/ }).check();
  await shot(page, '03-exception-time', dry);
  await exceptions.getByRole('button', { name: '1 beslissing opslaan' }).click();
  await expect(page.getByText('Beslissingen opgeslagen. Het voorbeeld is bijgewerkt.')).toBeVisible();
  await expect(night.getByText('Tijd gekozen')).toBeVisible();

  await preview.getByRole('button', { name: 'Alle uitzonderingen' }).first().click();
  await expect(exceptions.getByTestId('import-exception').filter({ hasText: 'Rij 8' })).toContainText(
    'deze tijd bestaat niet',
  );
  await shot(page, '04-exceptions-all', dry);

  // 390 px: no sideways scrolling.
  await page.setViewportSize({ width: 390, height: 844 });
  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  expect(fits).toBe(true);
  await shot(page, '05-dry-run-390px', dry);
  await page.setViewportSize({ width: 1280, height: 900 });

  // English.
  const toEnglish = page.getByRole('button', { name: 'English' }).first();
  if ((await toEnglish.getAttribute('aria-pressed')) !== 'true') await toEnglish.click();
  await expect(dry.getByRole('heading', { name: 'Dry run', exact: true })).toBeVisible();
  await expect(preview.getByText('Preview (dry run 2)')).toBeVisible();
  await shot(page, '06-dry-run-english', dry);
  await page.getByRole('button', { name: 'Nederlands' }).first().click();
  await page.context().close();
});

test('a Location Manager runs a dry run but cannot permit dietary data (import.dietary)', async ({ browser }) => {
  const page = await open(browser, env.people.manager);
  const detail = await uploadAndMap(page, UTRECHT);
  const dry = detail.getByTestId('import-dryrun');
  await expect(dry.getByTestId('import-dietary-locked')).toContainText('alleen de eigenaar');
  await expect(dry.getByRole('checkbox')).toHaveCount(0);
  await shot(page, '07-manager-dietary-locked', dry);
  await dry.getByRole('button', { name: 'Proefimport starten' }).click();
  await expect(dry.getByTestId('import-preview')).toBeVisible({ timeout: 60_000 });
  await expect(dry.getByTestId('import-dietary-state')).toContainText('worden niet geïmporteerd');
  await page.context().close();
});
