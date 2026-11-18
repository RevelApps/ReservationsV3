import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { signIn } from './support/actions';
import { readEnvironment, ROOT } from './support/environment';

// Screenshots of the block B20 screens in Dutch and English for the product
// owner's sign-off (as DR-68 a for block B17): the suggestions on the "to be
// assigned" screen and "why this table" in the reservation editor. Run on
// purpose only:
//   E2E_SCREENSHOTS=1 npm run test:e2e
// They are committed under docs/implementation/screenshots/b20/.

const env = readEnvironment();
const OUT = resolve(ROOT, 'docs/implementation/screenshots/b20');
const UTRECHT = env.locations.utrecht;
// A day of its own: five days after the flows' day.
const DATE = new Date(Date.parse(`${env.dates.flow}T12:00:00Z`) + 5 * 86_400_000).toISOString().slice(0, 10);

test.skip(process.env.E2E_SCREENSHOTS !== '1', 'screenshots are made on request (E2E_SCREENSHOTS=1)');

/** Books the example bookings once through the real API; answers the dinner service and a seated reservation. */
async function prepare(page: Page): Promise<{ serviceId: string; seated: string }> {
  return page.evaluate(
    async ({ location, date }) => {
      const csrf = decodeURIComponent(document.cookie.match(/__Host-guestit_csrf=([^;]+)/)?.[1] ?? '');
      const me = (await (await fetch('/api/me')).json()) as { memberships: { organisationId: string | null }[] };
      const org = me.memberships.find((m) => m.organisationId)!.organisationId!;
      const base = `/api/orgs/${org}/locations/${location}`;
      type Row = { id: string; guest: { name: string } | null };
      const read = async () =>
        ((await (await fetch(`${base}/reservations?businessDate=${date}`)).json()) as { items: Row[] }).items;
      if ((await read()).length === 0) {
        const floor = (await (await fetch(`${base}/floor?date=${date}`)).json()) as {
          zones: { id: string; name: string }[];
          tables: { id: string; label: string }[];
        };
        const items = [
          { time: '18:00', partySize: 2, table: 'K1', name: 'Sanne de Vries' },
          { time: '18:30', partySize: 4, zone: 'Kamer', name: 'Familie Jansen' },
          { time: '19:00', partySize: 2, zone: 'Serre', name: 'Pieter Bakker' },
        ];
        for (const { table, zone, name, ...rest } of items) {
          const seat = table
            ? { type: 'table', id: floor.tables.find((t) => t.label === table)!.id }
            : { type: 'zone', id: floor.zones.find((z) => z.name === zone)!.id };
          await fetch(`${base}/reservations`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'X-CSRF-Token': csrf,
              'Idempotency-Key': crypto.randomUUID(),
            },
            body: JSON.stringify({ date, channel: 'counter', source: 'phone', seat, guest: { name }, ...rest }),
          });
        }
      }
      const day = (await (await fetch(`${base}/operational-day?businessDate=${date}`)).json()) as {
        services: { serviceId: string }[];
      };
      const seated = (await read()).find((r) => r.guest?.name === 'Sanne de Vries')!.id;
      return { serviceId: day.services[0]!.serviceId, seated };
    },
    { location: UTRECHT, date: DATE },
  );
}

const LANGS = [
  { lang: 'nl', english: false },
  { lang: 'en', english: true },
] as const;

for (const { lang, english } of LANGS) {
  test(`B20 screens in ${lang}`, async ({ browser }) => {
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

    await signIn(page, env.people.manager);
    await expect(page).toHaveURL(/reservations$/);
    const { serviceId, seated } = await prepare(page);
    if (english) await toLanguage('English');

    await page.goto(`/l/${UTRECHT}/assign?date=${DATE}&service=${serviceId}`);
    const panel = page.getByRole('region', { name: new RegExp(t('Voorstellen', 'Suggestions')) });
    await expect(panel.getByRole('listitem').first()).toBeVisible();
    await shot('01-suggestions');
    await page.setViewportSize({ width: 390, height: 844 });
    await shot('02-suggestions-phone');
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.goto(`/l/${UTRECHT}/reservations?date=${DATE}&r=${seated}`);
    await page.getByRole('tab', { name: t('Waarom deze tafel', 'Why this table') }).click();
    await expect(page.getByRole('list', { name: t('Waarom deze tafel', 'Why this table') })).toBeVisible();
    await shot('03-why-this-table');
    if (english) await toLanguage('Nederlands');
    await context.close();
  });
}
