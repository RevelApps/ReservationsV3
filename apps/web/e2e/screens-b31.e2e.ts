import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { signIn, chooseLanguage, inLanguage, openAdvanced } from './support/actions';
import { readEnvironment, ROOT } from './support/environment';

// Screenshots of the block B31 screens in Dutch and English for the product
// owner's sign-off (as DR-68 a for block B17): the paperclip in the list and
// the time matrix, the details' header line, the invoice-details section
// collapsed and open, the HQ overview marker, and the list and the details at
// 390 × 844 (register DR-92). Run on purpose only:
//   E2E_SCREENSHOTS=1 npm run test:e2e
// They are committed under docs/implementation/screenshots/b31/.

const env = readEnvironment();
const OUT = resolve(ROOT, 'docs/implementation/screenshots/b31');
const UTRECHT = env.locations.utrecht;
// Days 61 (Dutch) and 62 (English) ahead: no other suite books there (B30's screenshots use day 60).
const dayAhead = (days: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(Date.now() + days * 86_400_000);
test.skip(process.env.E2E_SCREENSHOTS !== '1', 'screenshots are made on request (E2E_SCREENSHOTS=1)');

/** Four reservations: nothing extra, a remark, invoice details, and all three with a file. Returns the last id. */
async function prepare(page: Page, english: boolean, DATE: string): Promise<string> {
  return page.evaluate(
    async ({ location, date, english }) => {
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
      let n = 0;
      const book = async (time: string, name: string, extra: Record<string, unknown>) => {
        const zone = floor.zones[n++ % floor.zones.length]!;
        const res = await fetch(`${base}/reservations`, {
          method: 'POST',
          headers: headers('application/json'),
          body: JSON.stringify({
            date,
            time,
            partySize: 2,
            channel: 'counter',
            source: 'phone',
            seat: { type: 'zone', id: zone.id },
            guest: { name },
            ...extra,
          }),
        });
        if (res.status !== 201) throw new Error(`booking ${name}: ${res.status} ${await res.text()}`);
        return ((await res.json()) as { reservation: { id: string } }).reservation.id;
      };
      await book('18:00', english ? 'Smith' : 'De Boer', {});
      await book('18:30', english ? 'Miller' : 'Visser', { note: english ? 'Nut allergy' : 'Notenallergie' });
      await book('19:00', english ? 'Hill' : 'Hendriks', {
        invoiceDetails: { name: 'Panningenevents', description: 'Kerstborrel Haton' },
      });
      const id = await book('19:30', english ? 'Jansen family' : 'Familie Jansen', {
        note: english ? 'Window table if possible' : 'Graag bij het raam',
        invoiceDetails: {
          name: 'Jansen Advies B.V.',
          address: 'Oudegracht 1\n3511 AA Utrecht',
          email: 'facturen@jansenadvies.example',
          attn: 'M. Jansen',
          vatNumber: 'NL123456789B01',
          kvkNumber: '12345678',
          description: english ? 'Team dinner' : 'Teamdiner',
        },
      });
      const pdf = new TextEncoder().encode(
        '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
      );
      await fetch(`${base}/reservations/${id}/attachments?filename=${encodeURIComponent('offerte.pdf')}`, {
        method: 'POST',
        headers: headers('application/pdf'),
        body: pdf,
      });
      return id;
    },
    { location: UTRECHT, date: DATE, english },
  );
}

const LANGS = [
  { lang: 'nl', english: false },
  { lang: 'en', english: true },
] as const;

for (const { lang, english } of LANGS) {
  test(`B31 screens in ${lang}`, async ({ browser }) => {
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
    const DATE = dayAhead(english ? 62 : 61);
    const day = `/l/${UTRECHT}/reservations?date=${DATE}`;

    await signIn(page, env.people.manager);
    await expect(page).toHaveURL(/\/(l\/[^/]+\/reservations|select-location)/);
    await page.goto(day);
    const id = await prepare(page, english, DATE);
    if (english) await toLanguage('English');

    await page.goto(day);
    await expect(page.getByTestId('paperclip')).toHaveCount(3);
    await shot('01-list-paperclip');

    await page.goto(`${day}&r=${id}`);
    await openAdvanced(page);
    await expect(page.getByTestId('info-line')).toBeVisible();
    await shot('02-details-header-line');

    const disclose = page.getByRole('button', { name: t('Factuurgegevens', 'Invoice details'), exact: true });
    await page.getByTestId('invoice').evaluate((el) => {
      const body = el.closest<HTMLElement>('.pbody')!;
      body.scrollTop += el.getBoundingClientRect().top - body.getBoundingClientRect().top - 8;
    });
    await shot('03-invoice-collapsed');
    await disclose.click();
    await page.getByTestId('invoice').evaluate((el) => {
      const body = el.closest<HTMLElement>('.pbody')!;
      body.scrollTop += el.getBoundingClientRect().top - body.getBoundingClientRect().top - 8;
    });
    await shot('04-invoice-open');

    await page.goto(`${day}&view=matrix`);
    const marked = page.locator('.mx-blk', { has: page.getByTestId('paperclip') }).last();
    await marked.evaluate((el) => {
      let box: HTMLElement | null = el.parentElement;
      while (box && box.scrollWidth <= box.clientWidth) box = box.parentElement;
      if (box) box.scrollLeft += el.getBoundingClientRect().left - box.getBoundingClientRect().left - 260;
    });
    await shot('05-matrix-marker');

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(day);
    await expect(page.getByTestId('paperclip').first()).toBeVisible();
    await shot('06-list-phone');
    await page.goto(`${day}&r=${id}`);
    await openAdvanced(page);
    await expect(page.getByTestId('info-line')).toBeVisible();
    await shot('07-details-phone');

    if (english) await toLanguage('Nederlands');
    await context.close();
  });
}
