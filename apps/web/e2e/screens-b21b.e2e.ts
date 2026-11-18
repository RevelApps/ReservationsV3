import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { signIn } from './support/actions';
import { readEnvironment, ROOT } from './support/environment';

// Screenshots of the block B21b screens in Dutch and English for the product
// owner's sign-off (as DR-68 a for block B17): the table planner's figures and
// today's expected guests on the reports page, and the predicted stay in the
// reservation editor (advisory; register DR-89). Run on purpose only:
//   E2E_SCREENSHOTS=1 npm run test:e2e
// They are committed under docs/implementation/screenshots/b21b/.

const env = readEnvironment();
const OUT = resolve(ROOT, 'docs/implementation/screenshots/b21b');
const UTRECHT = env.locations.utrecht;

test.skip(process.env.E2E_SCREENSHOTS !== '1', 'screenshots are made on request (E2E_SCREENSHOTS=1)');

/** A week of example bookings at Utrecht before today, once, with visits and a no-show. */
async function prepare(page: Page): Promise<void> {
  await page.evaluate(
    async ({ location }) => {
      const csrf = decodeURIComponent(document.cookie.match(/__Host-guestit_csrf=([^;]+)/)?.[1] ?? '');
      const me = (await (await fetch('/api/me')).json()) as { memberships: { organisationId: string | null }[] };
      const org = me.memberships.find((m) => m.organisationId)!.organisationId!;
      const base = `/api/orgs/${org}/locations/${location}`;
      const headers = () => ({
        'content-type': 'application/json',
        'X-CSRF-Token': csrf,
        'Idempotency-Key': crypto.randomUUID(),
      });
      const day = (offset: number) =>
        new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(
          new Date(Date.now() + offset * 864e5),
        );
      const first = await (await fetch(`${base}/reservations?businessDate=${day(-1)}`)).json();
      if ((first as { items: unknown[] }).items.length > 0) return;
      const floor = (await (await fetch(`${base}/floor?date=${day(-1)}`)).json()) as {
        tables: { id: string; label: string }[];
      };
      const names = ['Sanne de Vries', 'Familie Jansen', 'Pieter Bakker', 'Lotte Smit', 'Ahmed El Amrani'];
      const times = ['17:30', '18:00', '19:00', '19:30', '20:30'];
      const sources = ['widget', 'phone', 'google', 'widget', 'phone'];
      for (let offset = -6; offset <= -1; offset += 1) {
        for (let i = 0; i < 5; i += 1) {
          if ((i + offset) % 4 === 0) continue;
          const table = floor.tables[i % floor.tables.length]!;
          const res = await fetch(`${base}/reservations`, {
            method: 'POST',
            headers: headers(),
            body: JSON.stringify({
              date: day(offset),
              time: times[i],
              partySize: 2 + (i % 3),
              channel: 'counter',
              source: sources[i],
              seat: { type: 'table', id: table.id },
              guest: { name: names[i], email: `${names[i]!.split(' ')[0]!.toLowerCase()}@example.nl` },
            }),
          });
          if (res.status !== 201) continue;
          const { reservation } = (await res.json()) as { reservation: { id: string; version: number } };
          const action =
            i === 4 && offset === -2
              ? { path: 'no-show', body: { version: reservation.version } }
              : { path: 'visit', body: { visitStatus: 'done', version: reservation.version } };
          await fetch(`${base}/reservations/${reservation.id}/${action.path}`, {
            method: 'POST',
            headers: headers(),
            body: JSON.stringify(action.body),
          });
        }
      }
    },
    { location: UTRECHT },
  );
}

const LANGS = [
  { lang: 'nl', english: false },
  { lang: 'en', english: true },
] as const;

for (const { lang, english } of LANGS) {
  test(`B21b screens in ${lang}`, async ({ browser }) => {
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
    await page.goto(`/l/${UTRECHT}/reports`);
    await prepare(page);
    if (english) await toLanguage('English');
    await page.reload();
    const planner = page.getByRole('heading', { name: t('Tafelplanner', 'Table planner') });
    await planner.scrollIntoViewIfNeeded();
    await shot('01-reports-optimizer');
    await page
      .getByRole('heading', { name: t('Verwachte gasten vandaag', 'Expected guests today') })
      .scrollIntoViewIfNeeded();
    await shot('02-reports-demand');
    await page.setViewportSize({ width: 390, height: 844 });
    await planner.scrollIntoViewIfNeeded();
    await shot('03-reports-optimizer-phone');
    await page.setViewportSize({ width: 1440, height: 900 });
    const yesterday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(
      new Date(Date.now() - 864e5),
    );
    await page.goto(`/l/${UTRECHT}/reservations?date=${yesterday}`);
    await page.getByText('Sanne de Vries').first().click();
    await expect(page.getByTestId('predicted-stay')).toBeVisible();
    await shot('04-editor-predicted-stay');
    if (english) await toLanguage('Nederlands');
    await context.close();
  });
}
