import { expect, test } from '@playwright/test';
import { signIn } from './support/actions';
import { readEnvironment, sql, startWorker, stopWorker } from './support/environment';

// FEAT-024 P9 end to end (prototype v48 `SCR.menus`; register DR-161 ab),
// against the real api, worker, storage and scanner doubles and database: a
// manager adds a menu card, names it, uploads a PDF that the worker checks
// for viruses, and publishes it; the guest's booking page shows it as a
// button that opens the PDF.

const env = readEnvironment();
const UTRECHT = env.locations.utrecht;
let worker: number | undefined;
let slug = '';

const pdf = Buffer.from(
  `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\n% e2e ${Date.now()}\ntrailer<</Root 1 0 R>>\n%%EOF\n`,
  'latin1',
);

// Test rows only: the cards this file made (the application never deletes them).
const reset = async () => {
  await sql(env.ownerUrl, `DELETE FROM location_menu_view WHERE location_id = $1`, [UTRECHT]);
  await sql(env.ownerUrl, `DELETE FROM location_menu WHERE location_id = $1`, [UTRECHT]);
};

test.beforeAll(async () => {
  worker = startWorker(env);
  await reset();
  const rows = await sql<{ public_slug: string }>(env.ownerUrl, `SELECT public_slug FROM location WHERE id = $1`, [
    UTRECHT,
  ]);
  slug = rows[0]!.public_slug;
});
test.afterAll(async () => {
  if (worker) stopWorker(worker);
  await reset();
});

test('a manager uploads a menu PDF, it is checked and published, and guests open it from the booking page', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await signIn(page, env.people.manager);
  await page.goto(`/l/${UTRECHT}/settings/menus`);
  await expect(page.getByRole('heading', { name: "Menu's", level: 1 })).toBeVisible();
  await page
    .getByRole('button', { name: /^Nieuw menu/ })
    .first()
    .click();

  const title = page.getByLabel(/^Titel/);
  await title.fill('Dinerkaart 2026');
  await title.blur();
  await expect(page.getByRole('row').filter({ hasText: 'Dinerkaart 2026' })).toBeVisible();
  // Not publishable before there is a checked PDF.
  await expect(page.getByRole('switch', { name: 'Menu Dinerkaart 2026 gepubliceerd' })).toBeDisabled();

  await page.getByLabel('Kies een pdf').setInputFiles({ name: 'diner.pdf', mimeType: 'application/pdf', buffer: pdf });
  await expect(page.getByText(/diner\.pdf geüpload/)).toBeVisible();
  // The worker's scan releases it; the list looks again by itself.
  await expect(page.locator('.filerow')).toContainText('gecontroleerd', { timeout: 30_000 });
  await page.getByRole('switch', { name: 'Menu Dinerkaart 2026 gepubliceerd' }).click();
  await expect(page.getByText('Dinerkaart 2026 staat online.')).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'Dinerkaart 2026' })).toContainText('Gepubliceerd');

  const guest = await page.context().browser()!.newPage();
  await guest.goto(`/book/${slug}`);
  const link = guest.getByRole('navigation', { name: 'Menukaarten' }).getByRole('link', { name: 'Dinerkaart 2026' });
  await expect(link).toBeVisible();
  const response = await guest.request.get((await link.getAttribute('href'))!);
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toBe('application/pdf');
  expect((await response.body()).subarray(0, 5).toString('latin1')).toBe('%PDF-');
  await guest.close();

  // The open counts for this month.
  await page.reload();
  await expect(page.getByRole('row').filter({ hasText: 'Dinerkaart 2026' })).toContainText('1');
});
