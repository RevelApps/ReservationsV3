import { expect, type Locator, type Page, test } from '@playwright/test';
import { signIn } from './support/actions';
import { readEnvironment } from './support/environment';

// FEAT-023 (register DR-160): the quick "New reservation" panel against the
// real API — AC-1 (opens beside the planner), AC-3 (a phone booking in a few
// fields), AC-5 (required fields; since DR-205 the name only), AC-8 (dialog name,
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

test('a phone booking in the quick panel: only a name is asked (DR-205); a half phone number is not taken', async ({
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
  await expect(qp.getByRole('status')).toHaveText(/^\d\d:\d\d–\d\d:\d\d$/);

  await qp.getByRole('button', { name: 'Opslaan', exact: true }).click();
  await expect(qp.getByRole('status')).toHaveText('Vul een naam in.');
  await expect(qp.getByLabel('Naam', { exact: true })).toBeFocused();

  // DR-205: beside the planner on a tablet and a desktop the button stays in view too.
  for (const size of [
    { width: 820, height: 1180 },
    { width: 1180, height: 820 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(size);
    await expect(qp.getByRole('button', { name: 'Opslaan', exact: true })).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: `test-results/dr205-new-${size.width}.png` });
  }

  await choose(qp.getByLabel('Tijd'), '21:');
  await qp.getByLabel('Naam', { exact: true }).fill('Kees Snelpaneel');
  await qp.getByLabel('Telefoon (optioneel)').fill('06 12');
  await qp.getByRole('button', { name: 'Opslaan', exact: true }).click();
  await expect(qp.getByRole('status')).toHaveText('Controleer het telefoonnummer.');
  await qp.getByLabel('Telefoon (optioneel)').fill('');
  await qp.getByRole('button', { name: 'Opslaan', exact: true }).click();

  await expect(page.getByText('Reservering opgeslagen.')).toBeVisible();
  await expect(qp).toBeHidden();
  await expect(page.getByText('Kees Snelpaneel').first()).toBeVisible();
});

test('Save while the times of a new date are still loading says so and books at the second press', async ({ page }) => {
  await signIn(page, env.people.manager);
  await page.goto(`/l/${UTRECHT}/reservations?date=${DATE}&view=list&r=new`);
  const qp = panel(page);
  await expect(qp.getByRole('status')).toHaveText(/^\d\d:\d\d–\d\d:\d\d$/);
  await qp.getByLabel('Naam', { exact: true }).fill('Kees Snelle Opslag');
  const next = new Date(Date.parse(`${DATE}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  let arrive!: () => void;
  const waiting = new Promise<void>((resolve) => (arrive = resolve));
  await page.route(/operational-day/, async (route) => {
    await waiting;
    await route.continue();
  });
  await qp.getByLabel('Datum').fill(next);
  await expect(qp.getByRole('status')).toHaveText('Tijden laden…');
  const button = qp.getByRole('button', { name: 'Opslaan', exact: true });
  await button.click();
  await expect(qp.getByRole('status')).toContainText('nog niet geladen');
  arrive();
  await expect(qp.getByLabel('Tijd')).toHaveValue(new RegExp(`^${next} `));
  await button.click();
  await expect(page.getByText('Reservering opgeslagen.')).toBeVisible();
  await expect(qp).toBeHidden();
});

test('Escape closes the quick panel without saving', async ({ page }) => {
  await signIn(page, env.people.manager);
  await page.goto(`/l/${UTRECHT}/reservations?date=${DATE}&view=list&r=new`);
  await expect(panel(page)).toBeVisible();
  await panel(page).getByLabel('Naam', { exact: true }).fill('Niet bewaard');
  await page.keyboard.press('Escape');
  await expect(panel(page)).toBeHidden();
  await expect(page.getByText('Niet bewaard')).toHaveCount(0);
});
