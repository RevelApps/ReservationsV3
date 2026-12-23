import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { signIn, chooseLanguage, inLanguage, openAdvanced } from './support/actions';
import { readEnvironment, ROOT } from './support/environment';

// Screenshots of every block B17 screen in Dutch and English for the product
// owner's sign-off (register DR-68 a, as DR-28 for block B16). Run on purpose only:
//   E2E_SCREENSHOTS=1 npm run test:e2e
// They are committed under docs/implementation/screenshots/b17/.

const env = readEnvironment();
const OUT = resolve(ROOT, 'docs/implementation/screenshots/b17');
const UTRECHT = env.locations.utrecht;
const AMERSFOORT = env.locations.amersfoort;
// A day of its own, the day after the flows' day.
const DATE = new Date(Date.parse(`${env.dates.flow}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

test.skip(process.env.E2E_SCREENSHOTS !== '1', 'screenshots are made on request (E2E_SCREENSHOTS=1)');

/** Books the example day through the real API, as the signed-in user. */
async function bookExampleDay(page: Page) {
  await page.evaluate(
    async ({ location, date }) => {
      const csrf = decodeURIComponent(document.cookie.match(/__Host-guestit_csrf=([^;]+)/)?.[1] ?? '');
      const me = (await (await fetch('/api/me')).json()) as { memberships: { organisationId: string | null }[] };
      const org = me.memberships.find((m) => m.organisationId)!.organisationId!;
      const base = `/api/orgs/${org}/locations/${location}`;
      const existing = (await (await fetch(`${base}/reservations?businessDate=${date}`)).json()) as {
        items: unknown[];
      };
      if (existing.items.length > 0) return;
      const floor = (await (await fetch(`${base}/floor?date=${date}`)).json()) as {
        zones: { id: string; name: string }[];
        tables: { id: string; label: string }[];
      };
      const table = (label: string) => ({ type: 'table', id: floor.tables.find((t) => t.label === label)!.id });
      const zone = { type: 'zone', id: floor.zones[0]!.id };
      const book = (body: Record<string, unknown>) =>
        fetch(`${base}/reservations`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() },
          body: JSON.stringify({ date, partySize: 2, channel: 'counter', source: 'phone', ...body }),
        });
      await book({ time: '17:30', seat: table('K1'), guest: { name: 'Sanne de Vries', phone: '+31612345678' } });
      await book({
        time: '18:00',
        partySize: 4,
        seat: table('K2'),
        occasion: 'Verjaardag',
        tags: ['Allergie'],
        guest: { name: 'Familie Jansen', email: 'jansen@example.test' },
      });
      await book({ time: '19:00', seat: table('S1'), source: 'widget', guest: { name: 'Pieter Bakker' } });
      await book({ time: '19:30', partySize: 3, seat: zone, guest: { name: 'Lotte Smit' } });
      await book({ time: '20:00', seat: table('K1'), note: 'Raamtafel gevraagd', guest: { name: 'Ahmed El Amrani' } });
      await book({ time: '20:30', seat: zone, bookingStatus: 'request', guest: { name: 'Groep Van Dijk' } });
      const next = new Date(Date.parse(`${date}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
      await book({ date: next, time: '00:15', seat: table('S2'), guest: { name: 'Mila Visser' } });
    },
    { location: UTRECHT, date: DATE },
  );
}

const LANGS = [
  { lang: 'nl', english: false },
  { lang: 'en', english: true },
] as const;

for (const { lang, english } of LANGS) {
  test(`B17 screens in ${lang}`, async ({ browser }) => {
    test.setTimeout(120_000);
    mkdirSync(OUT, { recursive: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const shot = async (name: string) => {
      await page.waitForLoadState('networkidle');
      await page.screenshot({ path: resolve(OUT, `${name}.${lang}.png`), animations: 'disabled', caret: 'hide' });
    };
    const toLanguage = async (target: 'English' | 'Nederlands') => {
      if (await inLanguage(page, target)) return; // already the user's language
      const saved = page.waitForResponse((r) => r.url().endsWith('/api/auth/locale'));
      await chooseLanguage(page, target);
      await saved;
    };
    const t = (nl: string, en: string) => (english ? en : nl);

    await signIn(page, env.people.manager);
    await expect(page).toHaveURL(/reservations$/);
    await bookExampleDay(page);
    if (english) await toLanguage('English');

    const day = `/l/${UTRECHT}/reservations?date=${DATE}`;
    await page.goto(day);
    await expect(page.getByRole('table', { name: t('Reserveringen', 'Reservations') })).toBeVisible();
    await shot('01-day-list');
    await page.getByRole('button', { name: 'Familie Jansen', exact: true }).click();
    await expect(page.locator('.edcard h2')).toHaveText('Familie Jansen');
    await shot('02-editor');
    await openAdvanced(page);
    await page.getByRole('tab', { name: t('Historie', 'History') }).click();
    await shot('03-history');
    await page.goto(`${day}&r=new`);
    await expect(page.getByRole('heading', { name: t('Nieuwe reservering', 'New reservation') })).toBeVisible();
    await shot('04-new-reservation');
    await page.goto(`${day}&view=matrix`);
    await expect(page.getByRole('button', { name: /^Familie Jansen, 18:00/ })).toBeVisible();
    await shot('05-time-matrix');
    await page.goto(`${day}&mode=service&svc=1`);
    await expect(page.getByRole('table', { name: t('Reserveringen', 'Reservations') })).toContainText('00:15+1');
    await shot('06-service-view-after-midnight');
    await page.goto(day);
    // OS-002 § 8.2: the search is an action in Meer opties.
    await page.getByRole('button', { name: new RegExp(`^${t('Meer opties', 'More options')}`) }).click();
    await page.getByRole('button', { name: t('Zoek een gast of tafel', 'Search a guest or table') }).click();
    await page.getByRole('searchbox', { name: t('Zoek een gast of tafel', 'Search a guest or table') }).fill('Jansen');
    await page.getByRole('button', { name: new RegExp(`^${t('Meer opties', 'More options')}`) }).click();
    await shot('07-search-and-filters');

    // The editor on a phone: the guest name stays readable (DEF-004).
    await page.goto(`${day}`);
    await page.getByRole('button', { name: 'Ahmed El Amrani', exact: true }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await shot('08-editor-phone');
    await page.setViewportSize({ width: 1440, height: 900 });

    // The waitlist at Amersfoort is not the manager's: the admin shows it.
    if (english) await toLanguage('Nederlands');
    await context.clearCookies();
    await signIn(page, env.people.admin);
    await expect(page).toHaveURL(/select-location/);
    await page.goto(`/l/${AMERSFOORT}/waitlist`);
    if (english) await toLanguage('English');
    await page
      .getByRole('button', { name: t('Gast toevoegen', 'Add guest') })
      .first()
      .click();
    await page.getByLabel(new RegExp(`^${t('Naam', 'Name')}`)).fill('Eva de Boer');
    await page.getByLabel(t('Telefoon', 'Phone')).fill('+31687654321');
    await page
      .getByRole('button', { name: t('Gast toevoegen', 'Add guest') })
      .last()
      .click();
    await page.getByRole('button', { name: t('Tafel aanbieden', 'Offer a table') }).click();
    await expect(page.locator('.offerbox')).toBeVisible();
    await shot('09-waitlist-offer');
    await page.getByRole('button', { name: t('Van de lijst halen', 'Remove from the list') }).click();
    if (english) await toLanguage('Nederlands');
    await context.clearCookies();

    // Floor Staff: visit actions only, a read-only editor.
    await signIn(page, env.people.floorStaff);
    await expect(page).toHaveURL(/reservations$/);
    if (english) await toLanguage('English');
    await page.goto(day);
    await page.getByRole('button', { name: 'Sanne de Vries', exact: true }).click();
    await expect(page.getByText(t('Alleen bekijken', 'View only'))).toBeVisible();
    await shot('10-floor-staff');
    if (english) await toLanguage('Nederlands');
    await context.close();
  });
}
