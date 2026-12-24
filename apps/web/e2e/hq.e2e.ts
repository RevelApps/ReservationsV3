import { expect, type Page, test } from '@playwright/test';
import { openMenuGroup, signIn, openAdvanced } from './support/actions';
import { type Person, readEnvironment } from './support/environment';

// Block B22c end to end, against the real api and database (register DR-75):
// the organisation administrator's HQ menu, the day list over both locations
// with a booking HQ makes at the other location (marked "via het
// hoofdkantoor" in its history), the new-location form against the real
// server, and the sibling-link settings. A location manager has no HQ menu.

const env = readEnvironment();
const UTRECHT = env.locations.utrecht;
const AMERSFOORT = env.locations.amersfoort;
const DATE = env.dates.flow;
// OS-002: head office's pages are a section of the menu group Inzichten.
const hqMenu = async (page: Page) => {
  await openMenuGroup(page, 'Inzichten');
  return page.getByRole('group', { name: 'Hoofdkantoor' });
};

async function signedIn(page: Page, person: Person) {
  await signIn(page, person);
  await expect(page).toHaveURL(/\/(l\/[^/]+\/reservations|select-location)/);
}

test('HQ sees every location on one day and books at the other location, marked as HQ', async ({ page }) => {
  await signedIn(page, env.people.admin);
  await page.goto(`/l/${UTRECHT}/hq?date=${DATE}`);
  await expect((await hqMenu(page)).getByRole('link')).toHaveText([
    'Overzicht',
    'Locaties',
    'Rapportage',
    'Andere locaties tonen',
  ]);
  await expect(page.getByRole('heading', { name: 'Alle locaties', level: 1 })).toBeVisible();
  const amersfoort = page.locator('.hqcard').filter({ has: page.getByRole('heading', { name: /Amersfoort/ }) });
  await expect(amersfoort).toBeVisible();
  await expect(page.locator('.hqcard')).toHaveCount(2);

  // Open Amersfoort's workspace from the overview and book there.
  await amersfoort.getByRole('link', { name: 'Open locatie' }).click();
  await expect(page).toHaveURL(new RegExp(`/l/${AMERSFOORT}/reservations\\?date=${DATE}`));
  await page.getByRole('button', { name: 'Reservering', exact: true }).first().click();
  // FEAT-023: the full editor is behind "E-mail en arrangement" → "Open all options" in the quick panel.
  await page
    .locator('.qp')
    .getByRole('button', { name: /^(E-mail en arrangement|Email and type)/ })
    .click();
  await page.getByRole('button', { name: /^(Alle opties openen|Open all options)$/ }).click();
  const editor = page.locator('.edcard');
  await expect(editor.getByRole('heading', { name: 'Nieuwe reservering' })).toBeVisible();
  await editor.getByLabel(/^Naam/).fill('E2E Hoofdkantoor');
  await editor.getByRole('button', { name: 'Opslaan als reservering' }).click();
  await expect(page.getByText('Reservering opgeslagen.')).toBeVisible();

  // Back in the overview, the booking shows under Amersfoort; its history says HQ made it.
  await page.goto(`/l/${UTRECHT}/hq?date=${DATE}`);
  await amersfoort.getByRole('link', { name: 'E2E Hoofdkantoor' }).click();
  await expect(page).toHaveURL(new RegExp(`/l/${AMERSFOORT}/reservations\\?date=${DATE}&r=`));
  await openAdvanced(page);
  await page.getByRole('tab', { name: 'Historie' }).click();
  await expect(page.getByText(/via het hoofdkantoor/).first()).toBeVisible();
});

test('HQ opens the new-location form and the server refuses a public address already in use; sibling links', async ({
  page,
}) => {
  // A successful create is tested in the api and component tests; here the real
  // server answers without adding a third location to the shared e2e data.
  await signedIn(page, env.people.admin);
  await page.goto(`/l/${UTRECHT}/hq/locations`);
  const list = page.getByRole('table', { name: 'Locaties' });
  await expect(list.getByRole('row')).toHaveCount(3);
  const takenSlug = (await list.getByRole('row').nth(1).locator('td.mono').first().textContent())!.trim();
  await page.getByRole('button', { name: 'Nieuwe locatie' }).click();
  await page.getByLabel(/^Naam/).fill('E2E Zeist');
  await page.getByLabel(/^Interne naam/).fill('e2e-zeist');
  await page.getByLabel(/^Plaats/).fill('Zeist');
  await page.getByLabel(/^Adres van de boekingspagina/).fill(takenSlug);
  await page.getByRole('button', { name: 'Opslaan' }).click();
  await expect(page.getByText('Dit publieke adres is al in gebruik.')).toBeVisible();
  await expect(list.getByRole('row')).toHaveCount(3);

  await (await hqMenu(page)).getByRole('link', { name: 'Andere locaties tonen' }).click();
  const amersfoort = page.getByRole('switch', { name: /Amersfoort voorstellen/ });
  await expect(amersfoort).toHaveAttribute('aria-checked', 'true');
  await amersfoort.click();
  await page.getByRole('button', { name: 'Opslaan' }).click();
  await expect(page.getByText('Instelling opgeslagen')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('switch', { name: /Amersfoort voorstellen/ })).toHaveAttribute('aria-checked', 'false');
  // Back to the default for the files after this one.
  await page.getByRole('switch', { name: /Amersfoort voorstellen/ }).click();
  await page.getByRole('button', { name: 'Opslaan' }).click();
  await expect(page.getByText('Instelling opgeslagen').first()).toBeVisible();
});

test('a location manager has no HQ menu', async ({ page }) => {
  await signedIn(page, env.people.manager);
  await page.goto(`/l/${UTRECHT}/reservations?date=${DATE}`);
  await expect(page.getByRole('navigation', { name: 'Hoofdmenu' })).toBeVisible();
  await expect(await hqMenu(page)).toHaveCount(0);
});
