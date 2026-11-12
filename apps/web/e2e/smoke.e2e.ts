import { expect, test } from '@playwright/test';

test('staff entry shows the Dutch placeholder and switches to English', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Werkplek');
  await expect(page).toHaveTitle('Guestit Reserveringen');
  await page.getByRole('button', { name: 'English' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Workspace');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});

test('public entry follows the browser language', async ({ browser }) => {
  const context = await browser.newContext({ locale: 'en-GB' });
  const page = await context.newPage();
  await page.goto('/book.html');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Book online');
  await context.close();
});
