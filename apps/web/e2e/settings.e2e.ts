import { expect, type Page, test } from '@playwright/test';
import { signIn } from './support/actions';
import { type Person, readEnvironment } from './support/environment';

// Block B22a end to end, against the real api and database: the settings
// screens with HQ inheritance (register DR-72, DR-73). HQ (the organisation
// admin) changes a default, the Utrecht manager sees it, takes an own value
// and goes back to HQ's; a phase is created and switched off; Floor Staff
// read the phases but change nothing and do not open the manager's screens.
// The values changed here (booking horizon, a phase of its own) do not touch
// the counter bookings of the other suites.

const env = readEnvironment();
const UTRECHT = env.locations.utrecht;
const settingsSaved = (page: Page) => expect(page.getByText('Instelling opgeslagen')).toBeVisible();

async function signedIn(page: Page, person: Person) {
  await signIn(page, person);
  await expect(page).toHaveURL(/\/(l\/[^/]+\/reservations|select-location)/);
}

/** The row of one setting on a settings screen, by its title. */
const row = (page: Page, title: string) => page.locator('.setrow').filter({ hasText: title });

test('HQ sets a default; a location follows it, takes its own value and goes back', async ({ browser }) => {
  // HQ: the organisation admin changes the booking horizon for every location.
  const hq = await browser.newPage();
  await signedIn(hq, env.people.admin);
  await hq.goto(`/l/${UTRECHT}/settings/hq`);
  await expect(hq.getByRole('heading', { name: 'Standaarden van het hoofdkantoor', level: 2 })).toBeVisible();
  const horizon = hq.getByLabel('Boekingshorizon');
  await horizon.fill('120');
  await hq.getByRole('button', { name: 'Opslaan' }).first().click();
  await settingsSaved(hq);
  await hq.close();

  // The Utrecht manager sees HQ's value, with its source.
  const page = await browser.newPage();
  await signedIn(page, env.people.manager);
  await page.getByRole('button', { name: 'Instellingen' }).click();
  await expect(page).toHaveURL(new RegExp(`/l/${UTRECHT}/settings/general$`));
  // A location manager has no HQ screen.
  await expect(page.getByRole('link', { name: 'Hoofdkantoor' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Boekbaarheid' }).click();
  const horizonRow = row(page, 'Boekingshorizon');
  await expect(horizonRow).toContainText('Van het hoofdkantoor');
  await expect(horizonRow).toContainText('120');

  // An own value for Utrecht only.
  await horizonRow.getByRole('button', { name: 'Eigen waarde kiezen' }).click();
  await horizonRow.getByLabel('Boekingshorizon').fill('100');
  await page.getByRole('button', { name: 'Opslaan' }).click();
  await settingsSaved(page);
  await page.reload();
  await expect(row(page, 'Boekingshorizon')).toContainText('Eigen waarde');
  await expect(row(page, 'Boekingshorizon').getByLabel('Boekingshorizon')).toHaveValue('100');

  // Back to HQ's value: the override is removed, not copied.
  await row(page, 'Boekingshorizon').getByRole('button', { name: 'Hoofdkantoor volgen' }).click();
  await page.getByRole('button', { name: 'Opslaan' }).click();
  await settingsSaved(page);
  await page.reload();
  await expect(row(page, 'Boekingshorizon')).toContainText('Van het hoofdkantoor');
  await page.close();
});

test('a manager creates a phase and switches it off; Floor Staff only read the phases', async ({ browser }) => {
  const name = `E2E-fase ${Date.now() % 100000}`;
  const page = await browser.newPage();
  await signedIn(page, env.people.manager);
  await page.goto(`/l/${UTRECHT}/settings/phases`);
  await expect(page.getByRole('heading', { name: 'Reserveringsfases', level: 1 })).toBeVisible();
  // The default phases of a new location (seeded by the migration of block B22a).
  await expect(page.getByRole('switch').first()).toBeVisible();
  await page.getByRole('button', { name: 'Fase', exact: true }).click();
  await page.getByLabel(/^Naam/).fill(name);
  await page.getByRole('button', { name: 'Opslaan' }).click();
  await settingsSaved(page);
  const toggle = page.getByRole('switch', { name: `${name} actief` });
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await page.close();

  const floor = await browser.newPage();
  await signedIn(floor, env.people.floorStaff);
  await floor.goto(`/l/${UTRECHT}/settings/phases`);
  await expect(floor.getByText(name)).toBeVisible();
  await expect(floor.getByRole('button', { name: 'Fase', exact: true })).toHaveCount(0);
  await expect(floor.getByRole('switch', { name: `${name} actief` })).toBeDisabled();
  // The manager's screens are not there for Floor Staff: the server and the screen agree (404).
  await floor.goto(`/l/${UTRECHT}/settings/avail`);
  await expect(floor.getByRole('heading', { name: /niet gevonden/i })).toBeVisible();
  await floor.close();
});
