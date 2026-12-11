import { expect, test, type Page } from '@playwright/test';

/**
 * DEMO ONLY — smoke check of the clickable gift card preview (FEAT-025): the
 * real web app against the fetch shim and its made-up data. Every test fails on
 * an unhandled /api route, a fixture that no longer matches its contract, or an
 * uncaught page error.
 */
const LOC = '0192f0a0-0000-7000-8000-0000000000b1';
const BASE = `/l/${LOC}`;
const VOUCHER = `/bon/${'DemoBonDeGoudenLepel010'.padEnd(43, 'x')}`;
/** The voucher link of the seeded card ABCD-EFGH-JKLM-NPQR (€ 30 left of € 50). */
const CARD_1_LINK = `/bon/${'DemoBonDeGoudenLepel001'.padEnd(43, 'x')}`;
const SHOTS = 'test-results/preview-demo';
/**
 * FEAT-017 (DR-142): on a phone the staff app offers Today, Bookings, Messages
 * and Reports only, so the staff gift card screens are checked at 1440 px and
 * a tablet width; the phone runs the reservation, reports and guest pages.
 */
const WIDTHS = [1440, 820, 390];
const isPhone = (width: number) => width <= 560;

function watch(page: Page) {
  const problems: string[] = [];
  page.on('console', (message) => {
    const text = message.text();
    if (text.startsWith('[preview]') || (message.type() === 'error' && !/favicon/i.test(text)))
      problems.push(`${message.type()}: ${text.slice(0, 400)}`);
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  return {
    check: async () => {
      await expect(page.getByText('Er ging iets mis')).toHaveCount(0);
      expect(problems).toEqual([]);
      expect(await coveredControls(page)).toEqual([]);
    },
  };
}

/** The app's visible controls that the collapsed preview tab lies over (should be none). */
function coveredControls(page: Page) {
  return page.evaluate(() => {
    const tab = document.querySelector('[data-preview-demo="banner"] .pvd-pill')?.getBoundingClientRect();
    if (!tab) return [];
    const controls = document.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, [role="tab"]');
    return [...controls]
      .filter((el) => !el.closest('[data-preview-demo]') && el.checkVisibility())
      .filter((el) => {
        const box = el.getBoundingClientRect();
        if (box.width === 0 || box.height === 0) return false;
        const w = Math.min(box.right, tab.right) - Math.max(box.left, tab.left);
        const h = Math.min(box.bottom, tab.bottom) - Math.max(box.top, tab.top);
        if (w <= 0 || h <= 0) return false;
        // A full-width row keeps working when the tab hides a sliver of its edge:
        // covered means the tab hides the control's centre or a quarter of it.
        const cx = box.left + box.width / 2;
        const cy = box.top + box.height / 2;
        const centre = cx >= tab.left && cx <= tab.right && cy >= tab.top && cy <= tab.bottom;
        return centre || (w * h) / (box.width * box.height) > 0.25;
      })
      .map(
        (el) =>
          `${el.tagName.toLowerCase()} "${(el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 40)}"`,
      );
  });
}

async function fresh(page: Page) {
  await page.goto('/');
  await page.evaluate(() => sessionStorage.clear());
}

async function settled(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
}

for (const width of WIDTHS) {
  test.describe(`at ${width} px`, () => {
    test.use({ viewport: { width, height: isPhone(width) ? 844 : 900 } });

    test('sell a card, see its code once, redeem it by code', async ({ page }) => {
      test.skip(isPhone(width), 'not offered on a phone (DR-142)');
      const console = watch(page);
      await fresh(page);
      await page.goto(`${BASE}/gift-cards`);
      await expect(page.getByRole('heading', { name: 'Cadeaubonnen', level: 1 })).toBeVisible();
      await expect(page.getByRole('tab', { name: 'Arrangementen' })).toBeVisible();
      await expect(page.getByText('Iris van den Berg')).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/gift-cards-${width}.png`, fullPage: !isPhone(width) });

      await page.getByRole('button', { name: 'Bon verkopen' }).click();
      await expect(page.getByRole('heading', { name: 'Bon verkopen', level: 2 })).toBeVisible();
      await page.getByRole('group', { name: 'Bedrag' }).getByRole('button').first().click();
      await page.getByLabel('Naam van de koper').fill(`Preview Koper ${width}`);
      const pin = page.getByRole('radio').first();
      if (!(await pin.isChecked())) await pin.check();
      // The form is taller than a 900 px window and its footer cannot be scrolled
      // to (an app layout issue outside the preview), so Enter submits it.
      await expect(page.getByRole('button', { name: /^Verkopen · / })).toBeEnabled();
      await page.getByLabel('Naam van de koper').press('Enter');
      await expect(page.getByText('Bon van € 25,00 verkocht.')).toBeVisible();
      await expect(page.getByText('Je ziet deze code alleen nu.', { exact: false })).toBeVisible();
      const code = (await page.getByTestId('gc-code').innerText()).trim();
      expect(code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
      await settled(page);
      await page.screenshot({ path: `${SHOTS}/sold-${width}.png` });
      await page.getByRole('button', { name: 'Klaar' }).click();
      await expect(page.getByText(`Preview Koper ${width}`)).toBeVisible();

      await page.getByRole('button', { name: 'Inwisselen' }).first().click();
      await page.getByLabel('Code', { exact: true }).fill(code);
      await page.getByRole('button', { name: 'Zoek bon' }).click();
      await page.getByLabel('Bedrag dat de gast gebruikt').fill('10');
      await page.getByRole('button', { name: 'Inwisselen', exact: true }).last().click();
      await expect(page.getByText('€ 10,00 ingewisseld. Er staat nog € 15,00 op.')).toBeVisible();
      await settled(page);
      await page.screenshot({ path: `${SHOTS}/redeemed-${width}.png` });
      await console.check();
    });

    test('redeem the seeded card by its voucher link', async ({ page, baseURL }) => {
      test.skip(isPhone(width), 'not offered on a phone (DR-142)');
      const console = watch(page);
      await fresh(page);
      await page.goto(`${BASE}/gift-cards`);
      await page.getByRole('button', { name: 'Inwisselen' }).first().click();
      await page.getByLabel('Code', { exact: true }).fill(`${baseURL}${CARD_1_LINK}`);
      await page.getByRole('button', { name: 'Zoek bon' }).click();
      await page.getByLabel('Bedrag dat de gast gebruikt').fill('12,50');
      await page.getByRole('button', { name: 'Inwisselen', exact: true }).last().click();
      await expect(page.getByText('€ 12,50 ingewisseld. Er staat nog € 17,50 op.')).toBeVisible();
      await console.check();
    });

    test('the preview tab opens its links', async ({ page }) => {
      test.skip(isPhone(width), 'the staff gift card screens are not offered on a phone (DR-142)');
      const console = watch(page);
      await fresh(page);
      await page.goto(`${BASE}/today`);
      await expect(page.getByRole('heading', { level: 1 })).toContainText('Sanne');
      await page.getByRole('button', { name: /Voorbeeld met verzonnen gegevens/ }).click();
      const banner = page.getByRole('region', { name: 'Voorbeeld' });
      await expect(
        banner.getByText('Voorbeeld met verzonnen gegevens — er wordt niets opgeslagen of verstuurd'),
      ).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/banner-${width}.png` });
      await banner.getByRole('link', { name: 'Bon verkopen' }).click();
      await expect(page.getByRole('heading', { name: 'Bon verkopen', level: 2 })).toBeVisible();
      await banner.getByRole('button', { name: 'Inklappen' }).click();
      await expect(banner).toHaveCount(0);
      await console.check();
    });

    test('card panel: undo, extend, resend and the PDF', async ({ page }) => {
      test.skip(isPhone(width), 'not offered on a phone (DR-142)');
      const console = watch(page);
      await fresh(page);
      await page.goto(`${BASE}/gift-cards`);
      await page.getByText('Anna de Boer').click();
      await expect(page.getByRole('heading', { name: 'Geschiedenis' })).toBeVisible();
      await page.getByRole('button', { name: 'Terugdraaien' }).first().click();
      await page.getByLabel('Reden').first().fill('Verkeerde bon gescand');
      await page.getByRole('button', { name: 'Terugdraaien' }).last().click();
      await expect(page.getByText('De inwisseling is teruggedraaid.')).toBeVisible();
      await page.getByRole('button', { name: 'Opnieuw mailen' }).click();
      await expect(page.getByText(/De bon is opnieuw verstuurd naar/)).toBeVisible();
      const download = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Download pdf' }).click();
      expect((await download).suggestedFilename()).toMatch(/\.pdf$/);
      await page.getByLabel('Verlengen tot').fill('2028-06-30');
      await page.getByRole('button', { name: 'Verlengen', exact: true }).click();
      await expect(page.getByText('De bon is verlengd.')).toBeVisible();
      await settled(page);
      await page.screenshot({ path: `${SHOTS}/card-panel-${width}.png` });
      await console.check();
    });

    test('settings: edit and save a product', async ({ page }) => {
      test.skip(isPhone(width), 'not offered on a phone (DR-142)');
      const console = watch(page);
      await fresh(page);
      await page.goto(`${BASE}/settings/gcards`);
      await expect(page.getByRole('heading', { name: 'Cadeaubonnen & arrangementen', level: 1 })).toBeVisible();
      await expect(page.getByText('Groepsbon alle vestigingen')).toBeVisible();
      await page.getByRole('button', { name: 'Cadeaubon', exact: true }).first().click();
      await expect(page.getByText('Ontwerp van de bon')).toBeVisible();
      await page.getByLabel('Omschrijving').fill('Voor een avond aan de gracht');
      await settled(page);
      await page.screenshot({ path: `${SHOTS}/product-editor-${width}.png` });
      await page.getByRole('button', { name: 'Opslaan' }).click();
      await expect(page.getByText('Cadeaubon is opgeslagen.')).toBeVisible();
      // The made-up data lives in sessionStorage, so a reload keeps the change.
      await page.reload();
      await page.getByRole('button', { name: 'Cadeaubon', exact: true }).first().click();
      await expect(page.getByLabel('Omschrijving')).toHaveValue('Voor een avond aan de gracht');
      await console.check();
    });

    test('reports show the gift card section; HQ settings load', async ({ page }) => {
      const console = watch(page);
      await fresh(page);
      await page.goto(`${BASE}/reports`);
      await expect(page.getByRole('heading', { name: 'Cadeaubonnen en arrangementen' })).toBeVisible();
      await page.getByRole('heading', { name: 'Cadeaubonnen en arrangementen' }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${SHOTS}/reports-${width}.png` });
      if (isPhone(width)) return console.check();
      await page.goto(`${BASE}/settings/hq`);
      await expect(page.getByText('Groepsbon alle vestigingen')).toBeVisible();
      await console.check();
    });

    test('the reservation editor shows the reserved package', async ({ page }) => {
      const console = watch(page);
      await fresh(page);
      await page.goto(`${BASE}/reservations?view=list&r=0192f0a0-0000-7000-8000-005e00000001`);
      await expect(page.getByRole('heading', { name: 'Hanna Willemsen' })).toBeVisible();
      await expect(page.getByText('Gereserveerd')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Vrijgeven' })).toBeVisible();
      await settled(page);
      await page.screenshot({ path: `${SHOTS}/reservation-${width}.png` });
      await console.check();
    });

    test('booking page: a package code to a confirmed booking', async ({ page }) => {
      const console = watch(page);
      await fresh(page);
      await page.goto('/book/de-gouden-lepel');
      await expect(page.getByRole('heading', { name: 'Reserveer je tafel', level: 1 })).toBeVisible();
      await page.getByRole('button', { name: 'Ik heb een cadeaubon of arrangement' }).click();
      await page.getByLabel('Code van je cadeaubon of arrangement').fill('KERS-TARR-ANGE-MENT');
      await page.getByRole('button', { name: 'Toepassen' }).click();
      await expect(page.getByText(/Arrangement: Kerstarrangement voor 4 personen/)).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/booking-code-${width}.png`, fullPage: true });
      await page.getByRole('group', { name: 'Beschikbare tijden' }).getByRole('button').first().click();
      await page.getByRole('button', { name: 'Verder' }).click();
      await expect(page.getByRole('heading', { name: 'Je gegevens', level: 1 })).toBeVisible();
      await page.getByLabel('Naam', { exact: true }).fill('Preview Gast');
      await page.getByLabel('E-mailadres').fill('gast@example.invalid');
      const phone = page.getByLabel('Mobiel nummer');
      if (await phone.count()) await phone.fill('06 1234 5678');
      await page.getByRole('button', { name: 'Reserveren' }).click();
      await expect(page.getByRole('heading', { name: 'Je tafel staat klaar.', level: 1 })).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/booked-${width}.png`, fullPage: true });
      await console.check();
    });

    test('the voucher page shows the design colour and image', async ({ page }) => {
      const console = watch(page);
      await fresh(page);
      await page.goto(VOUCHER);
      await expect(page.getByRole('heading', { name: 'Je cadeaubon van De Gouden Lepel' })).toBeVisible();
      await expect(page.locator('.pub-voucher-card')).toHaveCSS('background-color', 'rgb(47, 75, 58)');
      const image = page.getByRole('img', { name: 'Afbeelding bij de bon van De Gouden Lepel' });
      await expect(image).toBeVisible();
      expect(await image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
      await expect(page.getByRole('img', { name: 'QR-code van je bon' })).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/voucher-${width}.png`, fullPage: true });
      await console.check();
    });
  });
}
