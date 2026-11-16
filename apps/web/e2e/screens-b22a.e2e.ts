import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { signIn } from './support/actions';
import { readEnvironment, ROOT } from './support/environment';

// Screenshots of the block B22a settings screens in Dutch and English for the
// product owner's sign-off (as for blocks B17 and B18), and the top bar at
// 390 px with the short language codes (register DR-70). Run on purpose only:
//   E2E_SCREENSHOTS=1 npm run test:e2e
// They are committed under docs/implementation/screenshots/b22a/.

const env = readEnvironment();
const OUT = resolve(ROOT, 'docs/implementation/screenshots/b22a');
const UTRECHT = env.locations.utrecht;

test.skip(process.env.E2E_SCREENSHOTS !== '1', 'screenshots are made on request (E2E_SCREENSHOTS=1)');

const LANGS = [
  { lang: 'nl', english: false },
  { lang: 'en', english: true },
] as const;

for (const { lang, english } of LANGS) {
  test(`B22a screens in ${lang}`, async ({ browser }) => {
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
    const open = async (section: string, heading: string) => {
      await page.goto(`/l/${UTRECHT}/settings/${section}`);
      await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
    };

    // The Utrecht manager's settings.
    await signIn(page, env.people.manager);
    await expect(page).toHaveURL(/reservations$/);
    if (english) await toLanguage('English');
    await open('general', t('Restaurantgegevens', 'Restaurant details'));
    await shot('01-general');
    await open('avail', t('Boekbaarheid', 'Bookability'));
    await shot('02-bookability-inherited');
    await open('hours', t('Openingstijden', 'Opening hours'));
    await shot('03-opening-hours');
    await open('zones', t('Tafels & zones', 'Tables & zones'));
    await shot('04-tables-zones');
    await open('stay', t('Verblijfsduur', 'Length of stay'));
    await shot('05-stay');
    await open('arrival', t('Aankomstbeheer', 'Arrival management'));
    await shot('06-arrival');
    await open('rules', t('Reserveringsregels', 'Reservation rules'));
    await shot('07-rules');
    await open('phases', t('Reserveringsfases', 'Reservation phases'));
    await shot('08-phases');
    await open('rtags', t('Reserveringskenmerken', 'Reservation attributes'));
    await shot('09-reservation-attributes');
    await open('offers', t('Aanbiedingen', 'Offers'));
    await page.getByRole('button', { name: t('Aanbieding', 'Offer'), exact: true }).click();
    await shot('10-offer-editor');
    await open('widget', t('Boekingswidget', 'Booking widget'));
    await shot('11-widget');

    // DR-70: the top bar at 390 px shows the short language codes.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/l/${UTRECHT}/reservations`);
    await expect(page.locator('.lang-short').first()).toBeVisible();
    await page.screenshot({
      path: resolve(OUT, `12-topbar-390.${lang}.png`),
      clip: { x: 0, y: 0, width: 390, height: 120 },
      animations: 'disabled',
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    if (english) await toLanguage('Nederlands');
    await context.clearCookies();

    // HQ's defaults, as the organisation admin.
    await signIn(page, env.people.admin);
    await expect(page).toHaveURL(/select-location/);
    await page.goto(`/l/${UTRECHT}/settings/hq`);
    if (english) await toLanguage('English');
    await expect(
      page.getByRole('heading', { name: t('Standaarden van het hoofdkantoor', 'Head office defaults'), level: 2 }),
    ).toBeVisible();
    await shot('13-hq-defaults');
    if (english) await toLanguage('Nederlands');
    await context.close();
  });
}
