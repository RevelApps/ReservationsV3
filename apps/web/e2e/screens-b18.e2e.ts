import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { signIn } from './support/actions';
import { readEnvironment, ROOT } from './support/environment';

// Screenshots of the block B18 screens in Dutch and English for the product
// owner's sign-off (as DR-68 a for block B17). Run on purpose only:
//   E2E_SCREENSHOTS=1 npm run test:e2e
// They are committed under docs/implementation/screenshots/b18/.

const env = readEnvironment();
const OUT = resolve(ROOT, 'docs/implementation/screenshots/b18');
const UTRECHT = env.locations.utrecht;
const AMERSFOORT = env.locations.amersfoort;
// A day of its own: three days after the flows' day.
const DATE = new Date(Date.parse(`${env.dates.flow}T12:00:00Z`) + 3 * 86_400_000).toISOString().slice(0, 10);

test.skip(process.env.E2E_SCREENSHOTS !== '1', 'screenshots are made on request (E2E_SCREENSHOTS=1)');

/** Books the example bookings through the real API, as the signed-in user (once). */
async function book(page: Page, location: string, date: string, items: Record<string, unknown>[]) {
  await page.evaluate(
    async ({ location, date, items }) => {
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
      for (const item of items) {
        const { table, zone, ...rest } = item as { table?: string; zone?: string };
        const seat = table
          ? { type: 'table', id: floor.tables.find((t) => t.label === table)!.id }
          : { type: 'zone', id: floor.zones.find((z) => z.name === zone)!.id };
        await fetch(`${base}/reservations`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() },
          body: JSON.stringify({ date, partySize: 2, channel: 'counter', source: 'phone', seat, ...rest }),
        });
      }
    },
    { location, date, items },
  );
}

const LANGS = [
  { lang: 'nl', english: false },
  { lang: 'en', english: true },
] as const;

for (const { lang, english } of LANGS) {
  test(`B18 screens in ${lang}`, async ({ browser }) => {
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

    // The work list at Utrecht, on a day of its own.
    await signIn(page, env.people.manager);
    await expect(page).toHaveURL(/reservations$/);
    await book(page, UTRECHT, DATE, [
      { time: '17:30', table: 'K1', guest: { name: 'Sanne de Vries' } },
      { time: '18:00', partySize: 4, zone: 'Kamer', guest: { name: 'Familie Jansen' } },
      { time: '18:30', zone: 'Serre', guest: { name: 'Pieter Bakker' } },
      { time: '19:15', partySize: 3, zone: 'Kamer', guest: { name: 'Lotte Smit' } },
      { time: '20:00', zone: 'Serre', occasion: 'Verjaardag', guest: { name: 'Ahmed El Amrani' } },
    ]);
    if (english) await toLanguage('English');
    const sanne = (await page.evaluate(
      async ({ location, date }) => {
        const me = (await (await fetch('/api/me')).json()) as { memberships: { organisationId: string | null }[] };
        const org = me.memberships.find((m) => m.organisationId)!.organisationId!;
        const list = (await (
          await fetch(`/api/orgs/${org}/locations/${location}/reservations?businessDate=${date}`)
        ).json()) as { items: { id: string; guest: { name: string } | null }[] };
        return list.items.find((r) => r.guest?.name === 'Sanne de Vries')!.id;
      },
      { location: UTRECHT, date: DATE },
    ))!;
    const services = `/l/${UTRECHT}/reservations?date=${DATE}&mode=service&svc=0`;
    await page.goto(services);
    await page.getByRole('link', { name: new RegExp(t('Toewijzen', 'To assign')) }).click();
    const list = page.getByRole('table', { name: t('Nog toe te wijzen', 'To be assigned') });
    await expect(list.getByRole('row')).toHaveCount(5);
    await shot('01-work-list');
    await list.getByRole('row').filter({ hasText: 'Familie Jansen' }).click();
    await expect(
      page.getByRole('group', { name: t('1. Tafel of combinatie kiezen', '1. Choose a table or combination') }),
    ).toBeVisible();
    await shot('02-work-list-panel');
    await page.setViewportSize({ width: 1024, height: 768 });
    await shot('03-work-list-tablet');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(page.url().replace(/&sel=[^&]+/, ''));
    await expect(list).toBeVisible();
    await shot('04-work-list-phone');
    await page.setViewportSize({ width: 1440, height: 900 });

    // A locked table in the editor and the day list.
    await page.goto(`/l/${UTRECHT}/reservations?date=${DATE}&r=${sanne}`);
    const editor = page.locator('.edcard');
    if ((await editor.getByText(t('Vastgezet', 'Locked'), { exact: true }).count()) === 0) {
      await editor.getByRole('button', { name: t('Meer acties', 'More actions') }).click();
      await page.getByRole('menuitem', { name: t('Tafel vastzetten', 'Lock table') }).click();
    }
    await expect(editor.getByLabel(t('Tafel', 'Table'))).toBeDisabled();
    await shot('05-editor-locked');
    await editor.getByRole('button', { name: t('Meer acties', 'More actions') }).click();
    await page.getByRole('menuitem', { name: t('Tafel ontgrendelen', 'Unlock table') }).click();
    await expect(editor.getByLabel(t('Tafel', 'Table'))).toBeEnabled();
    if (english) await toLanguage('Nederlands');
    await context.clearCookies();

    // The floor overview and a walk-in at Amersfoort, today (open all day).
    await signIn(page, env.people.admin);
    await expect(page).toHaveURL(/select-location/);
    await page.goto(`/l/${AMERSFOORT}/floor`);
    if (english) await toLanguage('English');
    const tiles = page.getByRole('list', { name: t('Tafels van Zaal', 'Tables of Zaal') });
    await expect(tiles.getByRole('listitem')).toHaveCount(4);
    if ((await tiles.locator('.ftile.bezet').count()) === 0) {
      await page.getByRole('button', { name: /^Walk-in/ }).click();
      await page
        .getByRole('dialog')
        .getByRole('button', { name: t('4 gasten', '4 guests') })
        .click();
      await page.getByRole('dialog').getByRole('button', { name: /A\d$/ }).first().click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
    await expect(tiles.locator('.ftile.bezet')).not.toHaveCount(0);
    await shot('06-floor-overview');
    await page.getByRole('button', { name: /^Walk-in/ }).click();
    const dialog = page.getByRole('dialog', { name: t('Walk-in plaatsen', 'Seat a walk-in') });
    await dialog.getByRole('button', { name: t('2 gasten', '2 guests') }).click();
    await expect(dialog.getByRole('button', { name: t('Plaatsen', 'Seat') }).first()).toBeVisible();
    await shot('07-walk-in');
    await page.setViewportSize({ width: 390, height: 844 });
    await shot('08-walk-in-phone');
    await page.keyboard.press('Escape');
    await shot('09-floor-overview-phone');
    await page.setViewportSize({ width: 1440, height: 900 });
    if (english) await toLanguage('Nederlands');
    await context.close();
  });
}
