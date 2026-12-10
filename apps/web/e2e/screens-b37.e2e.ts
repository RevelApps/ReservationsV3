import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { readEnvironment, ROOT, sql } from './support/environment';

// Screenshots of the block B37 public pages in Dutch and English for the
// product owner's sign-off (as for blocks B17–B22c): the booking page's three
// steps and its confirmation, a full date with the group's other locations,
// and the manage page — on a desktop and at phone width (360 px). Run on
// purpose only:
//   E2E_SCREENSHOTS=1 npm run test:e2e
// They are committed under docs/implementation/screenshots/b37/.

const env = readEnvironment();
const OUT = resolve(ROOT, 'docs/implementation/screenshots/b37');

test.skip(process.env.E2E_SCREENSHOTS !== '1', 'screenshots are made on request (E2E_SCREENSHOTS=1)');

const amsterdam = (days: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(Date.now() + days * 86_400_000);

const VIEWS = [
  { lang: 'nl', english: false, width: 1440, height: 900, tag: 'desktop', ip: '10.38.0.1', days: 40 },
  { lang: 'en', english: true, width: 1440, height: 900, tag: 'desktop', ip: '10.38.0.2', days: 41 },
  { lang: 'nl', english: false, width: 360, height: 780, tag: 'phone', ip: '10.38.0.3', days: 42 },
  { lang: 'en', english: true, width: 360, height: 780, tag: 'phone', ip: '10.38.0.4', days: 43 },
] as const;

for (const view of VIEWS) {
  test(`B37 public pages in ${view.lang} (${view.tag})`, async ({ browser }) => {
    test.setTimeout(120_000);
    mkdirSync(OUT, { recursive: true });
    const [utrecht] = await sql<{ public_slug: string }>(
      env.ownerUrl,
      'SELECT public_slug FROM location WHERE id = $1',
      [env.locations.utrecht],
    );
    const slug = utrecht!.public_slug;
    const context = await browser.newContext({
      locale: view.english ? 'en-GB' : 'nl-NL',
      viewport: { width: view.width, height: view.height },
      extraHTTPHeaders: { 'X-Forwarded-For': view.ip },
    });
    const page = await context.newPage();
    const t = (nl: string, en: string) => (view.english ? en : nl);
    const shot = async (name: string) => {
      await page.waitForLoadState('networkidle');
      await page.screenshot({
        path: resolve(OUT, `${name}.${view.tag}.${view.lang}.png`),
        fullPage: true,
        animations: 'disabled',
        caret: 'hide',
      });
    };

    await page.goto(`/book/${slug}?date=${amsterdam(view.days)}`);
    // FEAT-024: party, date and times on one first screen; a tapped time is selected, Continue takes it.
    const times = page.getByRole('group', { name: t('Beschikbare tijden', 'Available times') });
    await expect(times.getByRole('button').first()).toBeVisible();
    await shot('01-party-and-date');
    await times.getByRole('button').nth(2).click();
    const next = page.getByRole('button', { name: t('Verder', 'Continue') });
    await expect(next).toBeEnabled();
    await shot('02-times');
    await next.click();
    await expect(page.getByRole('heading', { name: t('Je gegevens', 'Your details') })).toBeVisible();
    await fill(page, view.english, `screens-${view.tag}-${view.lang}-${Date.now()}@e2e.invalid`);
    await shot('03-details');
    await page.getByRole('button', { name: t('Reserveren', 'Reserve') }).click();
    await expect(page.getByRole('heading', { name: t('Je tafel staat klaar.', 'Your table is ready.') })).toBeVisible();
    await shot('04-confirmation');

    const manage = await page
      .getByRole('link', { name: t('Reservering beheren', 'Manage your reservation') })
      .getAttribute('href');
    await page.goto(manage!);
    await expect(page.getByRole('button', { name: t('Reservering annuleren', 'Cancel reservation') })).toBeVisible();
    await shot('05-manage');

    await page.goto(`/book/${slug}?date=${amsterdam(view.days)}&pax=9`);
    await expect(
      page.getByRole('navigation', { name: t('Onze andere locaties', 'Our other locations') }),
    ).toBeVisible();
    await shot('06-full-date-siblings');
    await context.close();
  });
}

async function fill(page: Page, english: boolean, address: string) {
  await page.getByLabel(english ? 'Name' : 'Naam', { exact: true }).fill(english ? 'Sam Smith' : 'Sanne de Vries');
  await page.getByLabel(english ? 'Email address' : 'E-mailadres').fill(address);
  const phone = page.getByLabel(english ? 'Mobile number' : 'Mobiel nummer');
  if (await phone.count()) await phone.fill('06 1234 5678');
}
