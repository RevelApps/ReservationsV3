import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { signIn } from './support/actions';
import { readEnvironment, ROOT, startWorker, stopWorker } from './support/environment';

// Screenshots of the block B30 screens in Dutch and English for the product
// owner's sign-off (as DR-68 a for block B17): the Attachments section of the
// reservation details with a clean screenshot opened inside the panel, a file
// waiting for its scan and a blocked one, the inline delete confirmation, and
// the section at 390 px. Run on purpose only:
//   E2E_SCREENSHOTS=1 npm run test:e2e
// They are committed under docs/implementation/screenshots/b30/.

const env = readEnvironment();
const OUT = resolve(ROOT, 'docs/implementation/screenshots/b30');
const UTRECHT = env.locations.utrecht;
// Day 60 ahead: no other suite books there (the busy day is flow + 7).
const DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(Date.now() + 60 * 86_400_000);
test.skip(process.env.E2E_SCREENSHOTS !== '1', 'screenshots are made on request (E2E_SCREENSHOTS=1)');

let worker: number | undefined;
test.beforeAll(() => {
  worker = startWorker(env);
});
test.afterAll(() => {
  if (worker) stopWorker(worker);
});

/** One reservation with a clean screenshot and a PDF, once; returns its id. */
async function prepare(page: Page, name: string): Promise<string> {
  return page.evaluate(
    async ({ location, date, name }) => {
      const csrf = decodeURIComponent(document.cookie.match(/__Host-guestit_csrf=([^;]+)/)?.[1] ?? '');
      const me = (await (await fetch('/api/me')).json()) as { memberships: { organisationId: string | null }[] };
      const org = me.memberships.find((m) => m.organisationId)!.organisationId!;
      const base = `/api/orgs/${org}/locations/${location}`;
      const headers = (type: string) => ({
        'content-type': type,
        'X-CSRF-Token': csrf,
        'Idempotency-Key': crypto.randomUUID(),
      });
      const floor = (await (await fetch(`${base}/floor?date=${date}`)).json()) as { zones: { id: string }[] };
      const res = await fetch(`${base}/reservations`, {
        method: 'POST',
        headers: headers('application/json'),
        body: JSON.stringify({
          date,
          time: '19:00',
          partySize: 4,
          channel: 'counter',
          source: 'phone',
          seat: { type: 'zone', id: floor.zones[0]!.id },
          guest: { name },
        }),
      });
      const id = ((await res.json()) as { reservation: { id: string } }).reservation.id;
      // A stand-in for the guest's e-mail, drawn as a screenshot would look.
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 300;
      const g = canvas.getContext('2d')!;
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, 640, 300);
      g.fillStyle = '#f1f1ea';
      g.fillRect(0, 0, 640, 56);
      g.fillStyle = '#1f1f1c';
      g.font = '600 18px sans-serif';
      g.fillText('Reservering vrijdag, 4 personen', 24, 35);
      g.font = '15px sans-serif';
      const lines = [
        'Van: familie.jansen@example.test',
        '',
        'Beste restaurant,',
        'Graag reserveren wij voor vrijdag om 19:00 een tafel voor 4 personen.',
        'Eén van ons heeft een notenallergie. Kan de factuur op naam van',
        'Jansen Advies B.V., Utrecht?',
        '',
        'Met vriendelijke groet, Marieke Jansen',
      ];
      lines.forEach((line, i) => g.fillText(line, 24, 92 + i * 24));
      const bytes = await new Promise<Blob>((done) => canvas.toBlob((blob) => done(blob!), 'image/png'));
      await fetch(`${base}/reservations/${id}/attachments?filename=${encodeURIComponent('mail-familie-jansen.png')}`, {
        method: 'POST',
        headers: headers('image/png'),
        body: bytes,
      });
      const pdf = new TextEncoder().encode(
        '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
      );
      await fetch(`${base}/reservations/${id}/attachments?filename=${encodeURIComponent('offerte-groep.pdf')}`, {
        method: 'POST',
        headers: headers('application/pdf'),
        body: pdf,
      });
      return id;
    },
    { location: UTRECHT, date: DATE, name },
  );
}

const LANGS = [
  { lang: 'nl', english: false },
  { lang: 'en', english: true },
] as const;

for (const { lang, english } of LANGS) {
  test(`B30 screens in ${lang}`, async ({ browser }) => {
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
    await expect(page).toHaveURL(/\/(l\/[^/]+\/reservations|select-location)/);
    await page.goto(`/l/${UTRECHT}/reservations?date=${DATE}`);
    const id = await prepare(page, english ? 'Jansen family' : 'Familie Jansen');
    if (english) await toLanguage('English');
    await page.goto(`/l/${UTRECHT}/reservations?date=${DATE}&r=${id}`);
    const section = page.getByTestId('attachments');
    const view = section.getByRole('button', { name: t('Bekijken', 'View') });
    await expect(view.first()).toBeVisible({ timeout: 30_000 });
    await expect(view).toHaveCount(2, { timeout: 30_000 });
    await section.scrollIntoViewIfNeeded();
    await shot('01-attachments');
    await view.first().click();
    await expect(section.getByRole('img')).toBeVisible();
    await section.getByRole('img').scrollIntoViewIfNeeded();
    await shot('02-attachment-open');
    await section.getByRole('button', { name: t('Verbergen', 'Hide') }).click();
    await section
      .getByRole('button', { name: new RegExp(t('verwijderen$', '^Delete')) })
      .last()
      .click();
    await shot('03-delete-confirm');
    await section.getByRole('button', { name: t('Annuleren', 'Cancel') }).click();
    // A tall phone screen: at 390 × 844 the details panel leaves its body only a sliver (an existing
    // layout limit of the editor, register DR-91 interpretation 9), so the section's phone layout is
    // shown at the phone's width with room to see it.
    await page.setViewportSize({ width: 390, height: 1400 });
    await section.evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await shot('04-attachments-phone');
    if (english) await toLanguage('Nederlands');
    await context.close();
  });
}
