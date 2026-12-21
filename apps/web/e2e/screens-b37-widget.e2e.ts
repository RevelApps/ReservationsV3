import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { readEnvironment, ROOT, sql } from './support/environment';

// Screenshots of the block B37 widget redesign for the product owner's
// sign-off: the first screen (party stepper, week row, times), a chosen time,
// the month calendar, the gift-card step and the details step — at phone
// width (390 px) and on a desktop (1440 px). Run on purpose only:
//   E2E_SCREENSHOTS=1 npx playwright test e2e/screens-b37-widget.e2e.ts
// They are committed under docs/implementation/screenshots/b37-widget/.

const env = readEnvironment();
const OUT = resolve(ROOT, 'docs/implementation/screenshots/b37-widget');

test.skip(process.env.E2E_SCREENSHOTS !== '1', 'screenshots are made on request (E2E_SCREENSHOTS=1)');

const amsterdam = (days: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(Date.now() + days * 86_400_000);

const VIEWS = [
  { width: 390, height: 844, tag: 'phone', ip: '10.39.0.1', days: 44 },
  { width: 1440, height: 900, tag: 'desktop', ip: '10.39.0.2', days: 45 },
] as const;

for (const view of VIEWS) {
  test(`B37 widget redesign (${view.tag})`, async ({ browser }) => {
    test.setTimeout(120_000);
    mkdirSync(OUT, { recursive: true });
    const [utrecht] = await sql<{ public_slug: string }>(
      env.ownerUrl,
      'SELECT public_slug FROM location WHERE id = $1',
      [env.locations.utrecht],
    );
    const context = await browser.newContext({
      locale: 'nl-NL',
      viewport: { width: view.width, height: view.height },
      extraHTTPHeaders: { 'X-Forwarded-For': view.ip },
    });
    const page = await context.newPage();
    const shot = async (name: string, fullPage = false) => {
      await page.waitForLoadState('networkidle');
      await page.screenshot({
        path: resolve(OUT, `${name}.${view.tag}.png`),
        fullPage,
        animations: 'disabled',
        caret: 'hide',
      });
    };

    await page.goto(`/book/${utrecht!.public_slug}?date=${amsterdam(view.days)}`);
    const times = page.getByRole('group', { name: 'Beschikbare tijden' });
    await expect(times.getByRole('button').first()).toBeVisible();
    await shot('01-first-screen');
    await times.getByRole('button').nth(2).click();
    await expect(page.getByRole('button', { name: /^Verder · / })).toBeEnabled();
    await shot('02-time-chosen');
    await shot('02b-time-chosen-full', true);

    await page.locator('.pub-monthbtn').click();
    await expect(page.getByRole('heading', { name: 'Kies een datum' })).toBeVisible();
    await shot('03-calendar');
    await page.getByRole('button', { name: 'Terug' }).click();

    const gift = page.getByRole('button', { name: 'Ik heb een cadeaubon of arrangement' });
    if (await gift.count()) {
      await gift.click();
      await shot('04-gift-card');
      await page.getByRole('button', { name: 'Terug' }).click();
    }

    await page.getByRole('button', { name: /^Verder · / }).click();
    await expect(page.getByRole('heading', { name: 'Je gegevens' })).toBeVisible();
    await shot('05-details');
    await context.close();
  });
}
