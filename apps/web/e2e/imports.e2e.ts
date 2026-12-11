import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { type Browser, expect, type Locator, type Page, test } from '@playwright/test';
import { signIn, chooseLanguage } from './support/actions';
import { readEnvironment, ROOT, startWorker, stopWorker } from './support/environment';

// Block B23 end to end, against the real api, database and worker with the
// simulated AI provider (AIMIG-001..004; DR-101). The organisation admin
// opens Settings → Data → Import and uploads a synthetic export: the worker
// analyses it, the screen shows each column with the proposed field, the
// confidence and the level; the admin corrects one column and saves. A file
// with phone numbers as party size shows that column as Low; an old .xls is
// refused with a way out; an XML file with an entity is not read. A Host
// has no import screen. Desktop and 390 px, Dutch and English.
//
// With E2E_SCREENSHOTS=1 the steps are also saved under
// docs/implementation/screenshots/b23/ for the product owner's sign-off.

const env = readEnvironment();
const SHOTS = process.env.E2E_SCREENSHOTS === '1';
const OUT = resolve(ROOT, 'docs/implementation/screenshots/b23');
const FIXTURES = resolve(ROOT, 'packages/backend/src/imports/fixtures');
const AMERSFOORT = env.locations.amersfoort;
const admin = env.people.admin;
let worker = 0;

test.beforeAll(() => {
  if (SHOTS) mkdirSync(OUT, { recursive: true });
  worker = startWorker(env);
});

test.afterAll(() => {
  stopWorker(worker);
});

/** The page, or (the settings screen scrolls inside its own pane) one part of it whole. */
async function shot(page: Page, name: string, part?: Locator) {
  if (!SHOTS) return;
  await page.waitForLoadState('networkidle');
  const options = { path: resolve(OUT, `${name}.png`), animations: 'disabled', caret: 'hide' } as const;
  if (!part) {
    await page.screenshot({ ...options, fullPage: true });
    return;
  }
  // A tall window, so the pane shows the whole part, then back.
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: size.width, height: 2600 });
  await part.screenshot(options);
  await page.setViewportSize(size);
}

async function open(browser: Browser, viewport = { width: 1280, height: 900 }, locale = 'nl-NL', person = admin) {
  const page = await (await browser.newContext({ locale, viewport })).newPage();
  await signIn(page, person);
  await expect(page).not.toHaveURL(/\/login/);
  return page;
}

/** One column's row of the mapping table, by its select's name. */
function row(page: Page, column: string) {
  return page
    .getByTestId('import-detail')
    .getByTestId('import-column')
    .filter({ has: page.getByRole('combobox', { name: `Veld voor kolom ${column}`, exact: true }) });
}

async function upload(page: Page, file: string) {
  await page.getByTestId('import-file').setInputFiles(resolve(FIXTURES, file));
}

test('the admin uploads an export, reviews the proposed mapping, corrects a column and saves', async ({ browser }) => {
  const page = await open(browser);
  await page.goto(`/l/${AMERSFOORT}/settings/import`);
  await expect(page.getByRole('heading', { name: 'Gegevens importeren', level: 1 })).toBeVisible();
  // Block B25: the import exists now; the note says when it happens.
  await expect(page.getByRole('note')).toContainText(
    'Er wordt niets geïmporteerd voordat je de proefimport hebt bekeken',
  );
  await shot(page, '01-import-start');

  await upload(page, 'reservations-semicolon.csv');
  const detail = page.getByTestId('import-detail');
  await expect(detail.getByTestId('import-column')).toHaveCount(10, { timeout: 20_000 });
  await expect(detail.getByTestId('import-ai')).toContainText('Guestit stelt een koppeling voor');
  await expect(detail.getByText('6 rijen en 10 kolommen gevonden (CSV)')).toBeVisible();
  await expect(detail.getByRole('combobox', { name: 'Veld voor kolom Datum' })).toHaveValue('reservation.date');
  await expect(row(page, 'Datum').getByText('Hoog')).toBeVisible();
  await expect(row(page, 'Status').getByText('waarden nog niet gekoppeld')).toBeVisible();
  await shot(page, '02-proposal', detail);

  await detail.getByRole('combobox', { name: 'Veld voor kolom Opmerking' }).selectOption('guest.notes');
  await expect(row(page, 'Opmerking').getByText('Gewijzigd')).toBeVisible();
  await detail.getByRole('button', { name: 'Koppeling opslaan' }).click();
  await expect(page.getByText('Koppeling opgeslagen.')).toBeVisible();
  await expect(detail.locator('.impdetailhead').getByText('Gekoppeld', { exact: true })).toBeVisible();
  await shot(page, '03-mapping-saved', detail);
});

// FEAT-025 (DR-164 c supersedes DR-101 c): an old .xls is read now; an old Word .doc is refused with a way out.
test('nonsense is Low, an old .doc is refused, an unsafe XML file is not read', async ({ browser }) => {
  const page = await open(browser);
  await page.goto(`/l/${AMERSFOORT}/settings/import`);
  await upload(page, 'reservations-nonsense.csv');
  const detail = page.getByTestId('import-detail');
  const party = row(page, 'Personen');
  await expect(party.getByText('Laag')).toBeVisible({ timeout: 20_000 });
  await expect(party.getByText('soort waarde past niet · voorbeeldrijen kloppen niet')).toBeVisible();
  await shot(page, '04-nonsense-low', detail);

  await page
    .getByTestId('import-file')
    .setInputFiles({
      name: 'brief.doc',
      mimeType: 'application/msword',
      buffer: readFileSync(resolve(FIXTURES, 'old-format.xls')),
    });
  await expect(page.getByText(/Sla het bestand op als \.docx of PDF/)).toBeVisible();
  await shot(page, '05-doc-refused');

  await upload(page, 'xxe.xml');
  await expect(page.getByTestId('import-detail').getByRole('alert')).toContainText(
    'om veiligheidsredenen niet gelezen',
    {
      timeout: 20_000,
    },
  );
  await shot(page, '06-unsafe-xml', page.getByTestId('import-detail'));
});

// FEAT-017 (DR-142): Settings is not offered on a phone (≤ 560 px); the narrowest window that shows it is 600 px.
test('XLSX at 600 px and in English', async ({ browser }) => {
  const phone = await open(browser, { width: 600, height: 844 });
  await phone.goto(`/l/${AMERSFOORT}/settings/import`);
  await upload(phone, 'reservations.xlsx');
  await expect(phone.getByTestId('import-detail').getByTestId('import-column')).toHaveCount(9, { timeout: 20_000 });
  const scroll = await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  expect(scroll).toBe(true);
  await shot(phone, '07-xlsx-600px', phone.getByTestId('import-detail'));

  await phone.context().close();

  const english = await open(browser, { width: 1280, height: 900 }, 'en-GB');
  await english.goto(`/l/${AMERSFOORT}/settings/import`);
  await chooseLanguage(english, 'English');
  await expect(english.getByRole('heading', { name: 'Import data', level: 1 })).toBeVisible();
  await upload(english, 'guests.json');
  await expect(english.getByTestId('import-detail').getByText('3 rows and 8 columns found (JSON)')).toBeVisible({
    timeout: 20_000,
  });
  await shot(english, '08-json-english', english.getByTestId('import-detail'));
  // Back to Dutch for the other suites that sign in as this person.
  await chooseLanguage(english, 'Nederlands');
  await english.context().close();
});

test('a Host has no import screen (import.execute)', async ({ browser }) => {
  const page = await open(browser, undefined, undefined, env.people.host);
  await page.goto(`/l/${AMERSFOORT}/settings/import`);
  await expect(page.getByRole('heading', { name: 'Gegevens importeren', level: 1 })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Importeren' })).toHaveCount(0);
});
