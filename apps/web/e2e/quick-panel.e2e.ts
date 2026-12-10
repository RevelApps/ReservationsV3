import { expect, type Locator, type Page, test } from '@playwright/test';
import { signIn } from './support/actions';
import { readEnvironment } from './support/environment';

// FEAT-023 (register DR-160): the quick "New reservation" panel against the
// real API — AC-1 (opens beside the planner), AC-3 (a phone booking in a few
// fields, with the composed name), AC-5 (required fields), AC-8 (dialog name,
// labelled fields), and Escape.

const env = readEnvironment();
const UTRECHT = env.locations.utrecht;
const DATE = env.dates.flow;
const panel = (page: Page) => page.getByRole('dialog', { name: 'Nieuwe reservering' });

async function choose(select: Locator, text: string) {
  let value: string | null = null;
  await expect
    .poll(async () => {
      value = await select.evaluate((element, wanted) => {
        const options = [...(element as HTMLSelectElement).options];
        return options.find((o) => !o.disabled && o.textContent!.trim().startsWith(wanted))?.value ?? null;
      }, text);
      return value;
    })
    .not.toBeNull();
  await select.selectOption(value!);
}

test('a phone booking in the quick panel: required fields first, then saved with the composed name', async ({
  page,
}) => {
  await signIn(page, env.people.manager);
  await expect(page).toHaveURL(/\/(l\/[^/]+\/reservations|select-location)/);
  await page.goto(`/l/${UTRECHT}/reservations?date=${DATE}&view=list`);
  await page.getByRole('button', { name: 'Reservering', exact: true }).first().click();
  const qp = panel(page);
  await expect(qp).toBeVisible();
  // No dark layer: the list behind stays usable.
  await expect(page.getByRole('heading', { level: 1, name: 'Reserveringen' })).toBeVisible();
  await expect(qp.getByRole('status')).toContainText('·');

  await qp.getByRole('button', { name: 'Opslaan', exact: true }).click();
  await expect(qp.getByRole('status')).toHaveText('Vul de achternaam in.');
  await expect(qp.getByLabel('Achternaam, verplicht')).toBeFocused();

  await choose(qp.getByLabel('Tijd'), '21:');
  await qp.getByRole('button', { name: 'Dhr.' }).click();
  await qp.getByLabel('Voornaam').fill('Kees');
  await qp.getByLabel('Achternaam, verplicht').fill('Snelpaneel');
  await qp.getByRole('button', { name: 'Opslaan', exact: true }).click();
  await expect(qp.getByRole('status')).toHaveText('Vul een telefoonnummer in.');
  await qp.getByLabel('Telefoon, verplicht').fill('06 1234 5670');
  await qp.getByRole('button', { name: 'Opslaan', exact: true }).click();

  await expect(page.getByText('Reservering opgeslagen.')).toBeVisible();
  await expect(qp).toBeHidden();
  await expect(page.getByText('Dhr. Snelpaneel').first()).toBeVisible();
});

test('Escape closes the quick panel without saving', async ({ page }) => {
  await signIn(page, env.people.manager);
  await page.goto(`/l/${UTRECHT}/reservations?date=${DATE}&view=list&r=new`);
  await expect(panel(page)).toBeVisible();
  await panel(page).getByLabel('Achternaam, verplicht').fill('Niet bewaard');
  await page.keyboard.press('Escape');
  await expect(panel(page)).toBeHidden();
  await expect(page.getByText('Niet bewaard')).toHaveCount(0);
});
