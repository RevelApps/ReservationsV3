import { expect, type Page, test } from '@playwright/test';
import { openMenuGroup, signIn } from './support/actions';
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
  // OS-002: Beheer is a menu group; its first page is Restaurantgegevens.
  await (await openMenuGroup(page, 'Beheer')).getByRole('link', { name: 'Restaurantgegevens' }).click();
  await expect(page).toHaveURL(new RegExp(`/l/${UTRECHT}/settings/general$`));
  // A location manager has no HQ screen.
  const beheer = await openMenuGroup(page, 'Beheer');
  await expect(beheer.getByRole('link', { name: 'Hoofdkantoor' })).toHaveCount(0);
  // FEAT-024 P8 part 4: as in v48, the horizon is under Reservation rules → Online booking,
  // saved at once (DR-161 b).
  await beheer.getByRole('link', { name: 'Reserveringsregels' }).click();
  await page.getByRole('button', { name: 'Online boeken' }).click();
  const utrechtHorizon = () => page.locator('.linkrow', { has: page.getByRole('group', { name: 'Boekingshorizon' }) });
  await expect(utrechtHorizon()).toContainText('Van het hoofdkantoor');
  await expect(utrechtHorizon()).toContainText('120 dagen');

  // An own value for Utrecht only: one step of 30 days, saved at once.
  await utrechtHorizon().getByRole('button', { name: 'Boekingshorizon lager' }).click();
  await expect(utrechtHorizon()).toContainText('Eigen waarde');
  await expect(utrechtHorizon()).toContainText('90 dagen');
  await expect(page.getByText('Alle wijzigingen opgeslagen')).toBeVisible();
  await page.reload();
  await expect(utrechtHorizon()).toContainText('Eigen waarde');
  await expect(utrechtHorizon()).toContainText('90 dagen');

  // Back to HQ's value: the override is removed, not copied.
  await utrechtHorizon().getByRole('button', { name: 'Hoofdkantoor volgen' }).click();
  await expect(utrechtHorizon()).toContainText('Van het hoofdkantoor');
  await page.reload();
  await expect(utrechtHorizon()).toContainText('Van het hoofdkantoor');
  await expect(utrechtHorizon()).toContainText('120 dagen');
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
  // FEAT-024 P9: as in v48 the phase is made once it has a name, without a Save button.
  await page.getByLabel(/^Naam/).fill(name);
  await page.getByLabel(/^Naam/).press('Enter');
  await expect(page.getByRole('heading', { name, level: 2 })).toBeVisible();
  await expect(page.getByText('Opgeslagen', { exact: true })).toBeVisible();
  const list = page.getByRole('table', { name: 'Reserveringsfases' });
  const toggle = list.getByRole('switch', { name: `Fase ${name} actief` });
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await page.close();

  const floor = await browser.newPage();
  await signedIn(floor, env.people.floorStaff);
  await floor.goto(`/l/${UTRECHT}/settings/phases`);
  await expect(floor.getByText(name)).toBeVisible();
  await expect(floor.getByRole('button', { name: 'Fase', exact: true })).toHaveCount(0);
  await expect(
    floor.getByRole('table', { name: 'Reserveringsfases' }).getByRole('switch', { name: `Fase ${name} actief` }),
  ).toBeDisabled();
  // The manager's screens are not there for Floor Staff: the server and the screen agree (404).
  await floor.goto(`/l/${UTRECHT}/settings/avail`);
  await expect(floor.getByRole('heading', { name: /niet gevonden/i })).toBeVisible();
  await floor.close();
});
