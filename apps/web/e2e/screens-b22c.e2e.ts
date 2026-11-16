import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { signIn } from './support/actions';
import { readEnvironment, ROOT } from './support/environment';

// Screenshots of the block B22c screens in Dutch and English for the product
// owner's sign-off (as for blocks B17, B18, B22a and B22b): the HQ overview
// over both locations with its week strip, the locations list and the
// new-location form, the sibling-link settings, and the history of the
// booking HQ made in hq.e2e.ts earlier in the same run (one worker, files in
// order). Run on purpose only:
//   E2E_SCREENSHOTS=1 npm run test:e2e
// They are committed under docs/implementation/screenshots/b22c/.

const env = readEnvironment();
const OUT = resolve(ROOT, 'docs/implementation/screenshots/b22c');
const UTRECHT = env.locations.utrecht;
const AMERSFOORT = env.locations.amersfoort;
const DATE = env.dates.flow;

test.skip(process.env.E2E_SCREENSHOTS !== '1', 'screenshots are made on request (E2E_SCREENSHOTS=1)');

const LANGS = [
  { lang: 'nl', english: false },
  { lang: 'en', english: true },
] as const;

for (const { lang, english } of LANGS) {
  test(`B22c screens in ${lang}`, async ({ browser }) => {
    test.setTimeout(120_000);
    mkdirSync(OUT, { recursive: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const shot = async (name: string) => {
      await page.waitForLoadState('networkidle');
      await page.screenshot({ path: resolve(OUT, `${name}.${lang}.png`), animations: 'disabled', caret: 'hide' });
    };
    const toLanguage = async (target: 'English' | 'Nederlands') => {
      const button = page.getByRole('button', { name: target }).first();
      if ((await button.getAttribute('aria-pressed')) === 'true') return;
      const saved = page.waitForResponse((r) => r.url().endsWith('/api/auth/locale'));
      await button.click();
      await saved;
    };
    const t = (nl: string, en: string) => (english ? en : nl);

    await signIn(page, env.people.admin);
    await expect(page).toHaveURL(/select-location/);
    await page.goto(`/l/${UTRECHT}/hq?date=${DATE}`);
    if (english) await toLanguage('English');
    await expect(page.getByRole('heading', { name: t('Alle locaties', 'All locations'), level: 1 })).toBeVisible();
    await expect(page.locator('.hqcard')).toHaveCount(2);
    await shot('01-hq-overview');

    await page.goto(`/l/${UTRECHT}/hq/locations`);
    await expect(page.getByRole('table', { name: t('Locaties', 'Locations') })).toBeVisible();
    await shot('02-hq-locations');
    await page.getByRole('button', { name: t('Nieuwe locatie', 'New location') }).click();
    await expect(page.getByLabel(t('Interne naam (slug)', 'Internal name (slug)'))).toBeVisible();
    await shot('03-hq-new-location');

    await page.goto(`/l/${UTRECHT}/hq/siblings`);
    await expect(
      page.getByRole('switch', { name: t('Andere locaties voorstellen', 'Suggest other locations') }),
    ).toBeVisible();
    await shot('04-hq-sibling-links');

    await page.goto(`/l/${UTRECHT}/hq?date=${DATE}`);
    await page.getByRole('link', { name: 'E2E Hoofdkantoor' }).first().click();
    await expect(page).toHaveURL(new RegExp(`/l/${AMERSFOORT}/reservations`));
    await page.getByRole('tab', { name: t('Historie', 'History') }).click();
    await expect(page.getByText(t('via het hoofdkantoor', 'via head office'), { exact: false }).first()).toBeVisible();
    await shot('05-history-via-hq');
    if (english) await toLanguage('Nederlands');
    await context.close();
  });
}
