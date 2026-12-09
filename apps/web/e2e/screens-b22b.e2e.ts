import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { signIn, chooseLanguage, inLanguage } from './support/actions';
import { readEnvironment, ROOT } from './support/environment';

// Screenshots of the block B22b screens in Dutch and English for the product
// owner's sign-off (as for blocks B17, B18 and B22a): the e-mail settings, the
// text editor with its preview, the message log, a reservation's Messages
// tab, automatic checkout on the stay screen, HQ's texts and the waitlist
// form with its e-mail field. Run on purpose only:
//   E2E_SCREENSHOTS=1 npm run test:e2e
// They are committed under docs/implementation/screenshots/b22b/. The
// reservation shown is the one notifications.e2e.ts books earlier in the same
// run (one worker, files in order).

const env = readEnvironment();
const OUT = resolve(ROOT, 'docs/implementation/screenshots/b22b');
const UTRECHT = env.locations.utrecht;
const DATE = env.dates.flow;

test.skip(process.env.E2E_SCREENSHOTS !== '1', 'screenshots are made on request (E2E_SCREENSHOTS=1)');

const LANGS = [
  { lang: 'nl', english: false },
  { lang: 'en', english: true },
] as const;

for (const { lang, english } of LANGS) {
  test(`B22b screens in ${lang}`, async ({ browser }) => {
    test.setTimeout(120_000);
    mkdirSync(OUT, { recursive: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const shot = async (name: string) => {
      await page.waitForLoadState('networkidle');
      await page.screenshot({ path: resolve(OUT, `${name}.${lang}.png`), animations: 'disabled', caret: 'hide' });
    };
    const toLanguage = async (target: 'English' | 'Nederlands') => {
      if (await inLanguage(page, target)) return;
      const saved = page.waitForResponse((r) => r.url().endsWith('/api/auth/locale'));
      await chooseLanguage(page, target);
      await saved;
    };
    const t = (nl: string, en: string) => (english ? en : nl);

    await signIn(page, env.people.manager);
    await expect(page).toHaveURL(/reservations$/);
    if (english) await toLanguage('English');

    await page.goto(`/l/${UTRECHT}/settings/emails`);
    await expect(page.getByRole('heading', { name: 'E-mails', level: 1 })).toBeVisible();
    await shot('01-emails');
    const texts = page.locator('.tpledit');
    // FEAT-024 P9: the message opens in the docked editor beside the list.
    await page.getByRole('button', { name: new RegExp(`^${t('Herinnering', 'Reminder')}$`) }).click();
    await expect(texts.getByLabel(t('Onderwerp', 'Subject'))).toBeVisible();
    await page
      .locator('.edcard')
      .last()
      .screenshot({ path: resolve(OUT, `02-text-editor.${lang}.png`), animations: 'disabled' });

    // FEAT-024 P8 part 4: automatic checkout is under General → Floor & time grid (v48).
    await page.goto(`/l/${UTRECHT}/settings/general?part=floor`);
    await expect(page.getByRole('combobox', { name: t('Automatisch uitchecken', 'Automatic checkout') })).toBeVisible();
    await shot('03-stay-auto-checkout');

    await page.goto(`/l/${UTRECHT}/settings/messages`);
    await expect(page.getByRole('heading', { name: t('Berichtenlog', 'Message log'), level: 1 })).toBeVisible();
    await shot('04-message-log');

    const day = `/l/${UTRECHT}/reservations?date=${DATE}`;
    await page.goto(day);
    const booked = page.locator('.msglog');
    const rows = page.getByRole('table', { name: t('Reserveringen', 'Reservations') }).getByRole('row');
    await expect(rows.nth(1)).toBeVisible();
    await rows.filter({ hasText: 'E2E Bericht' }).first().getByRole('button').first().click();
    await page.getByRole('tab', { name: t('Berichten', 'Messages') }).click();
    await expect(booked).toBeVisible();
    await shot('05-reservation-messages');

    await page.goto(`/l/${UTRECHT}/waitlist`);
    await page
      .getByRole('button', { name: t('Gast toevoegen', 'Add guest') })
      .first()
      .click();
    await expect(page.getByLabel(t('E-mail', 'Email'), { exact: true })).toBeVisible();
    await shot('06-waitlist-email');
    if (english) await toLanguage('Nederlands');
    await context.clearCookies();

    await signIn(page, env.people.admin);
    await expect(page).toHaveURL(/select-location/);
    await page.goto(`/l/${UTRECHT}/settings/hq`);
    if (english) await toLanguage('English');
    await expect(
      page.getByText(
        t('Geldt voor elke vestiging zonder eigen tekst.', 'Applies to every location without its own text.'),
      ),
    ).toBeVisible();
    await page.locator('.tplgrid').scrollIntoViewIfNeeded();
    await shot('07-hq-texts');
    if (english) await toLanguage('Nederlands');
    await context.close();
  });
}
