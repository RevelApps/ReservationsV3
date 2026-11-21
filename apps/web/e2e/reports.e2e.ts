import { expect, type Page, test } from '@playwright/test';
import { signIn } from './support/actions';
import { type Person, readEnvironment } from './support/environment';

// Block B21a end to end, against the real api and database: the reports page
// of a location (REP-001..003) and the cross-location report in the HQ area
// (REP-004), in Dutch and English, and Floor Staff without reports.

const env = readEnvironment();
const UTRECHT = env.locations.utrecht;

async function signedIn(page: Page, person: Person) {
  await signIn(page, person);
  await expect(page).toHaveURL(/\/(l\/[^/]+\/reservations|select-location)/);
}

test.describe('reports', () => {
  test('a manager opens the reports: figures, charts, days; another period; English', async ({ page }) => {
    await signedIn(page, env.people.manager);
    await page.getByRole('button', { name: 'Rapportages' }).click();
    await expect(page).toHaveURL(new RegExp(`/l/${UTRECHT}/reports$`));
    const tiles = page.getByRole('list', { name: 'Kerncijfers' });
    await expect(tiles.getByRole('listitem')).toHaveCount(8);
    await expect(tiles).toContainText('Geplande bezetting');
    await expect(page.getByRole('table', { name: 'Per dag en dienst' })).toBeVisible();
    await expect(page.getByRole('note')).toContainText('RevPASH');

    const asked = page.waitForResponse((r) => r.url().includes('/reports/summary') && r.status() === 200);
    await page.getByRole('button', { name: '90 dagen' }).click();
    await asked;
    await expect(page).toHaveURL(/days=90/);
    await expect(page.getByText(/Laatste 90 dagen/)).toBeVisible();

    await page.getByRole('button', { name: 'English' }).first().click();
    await expect(page.getByRole('heading', { name: 'Reports' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Key figures' })).toBeVisible();
    await page.getByRole('button', { name: 'Nederlands' }).first().click();
  });

  test('the organisation administrator compares the locations', async ({ page }) => {
    await signedIn(page, env.people.admin);
    await page.goto(`/l/${UTRECHT}/hq/reports`);
    const table = page.getByRole('table', { name: 'Per vestiging' });
    await expect(table.getByRole('row')).toHaveCount(4); // header, two locations, total
    await expect(table.getByRole('row').last()).toContainText('Totaal');
  });

  test('Floor Staff have no reports in the menu, and the server refuses them', async ({ page }) => {
    await signedIn(page, env.people.floorStaff);
    await expect(page.getByRole('navigation', { name: 'Hoofdmenu' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Rapportages' })).toHaveCount(0);
    await page.goto(`/l/${UTRECHT}/reports`);
    await expect(page.getByRole('alert')).toBeVisible();
  });
});
