import { expect, test, type Page } from '@playwright/test';

/**
 * DEMO ONLY — smoke check of the clickable preview (gift cards FEAT-025, campaigns FEAT-026): the
 * real web app against the fetch shim and its made-up data. Every test fails on
 * an unhandled /api route, a fixture that no longer matches its contract, or an
 * uncaught page error.
 */
const LOC = '0192f0a0-0000-7000-8000-0000000000b1';
const BASE = `/l/${LOC}`;
const API = `/orgs/0192f0a0-0000-7000-8000-0000000000a1/locations/${LOC}`;
/** The product Cadeaubon of Utrecht (€ 25/50/75/100 or a free amount). */
const GIFT_PRODUCT = '0192f0a0-0000-7000-8000-00d000000001';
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
      // The footer stays in view in a 900 px high window (the SellPanel fix of 52888e5).
      await expect(page.getByRole('button', { name: /^Verkopen · / })).toBeInViewport();
      await page.getByRole('button', { name: /^Verkopen · / }).click();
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
      // Exact: the Webshop card's "Voorwaarden opslaan" (DR-174 e) is on the same page.
      await page.getByRole('button', { name: 'Opslaan', exact: true }).click();
      await expect(page.getByText('Cadeaubon is opgeslagen.')).toBeVisible();
      // The made-up data lives in sessionStorage, so a reload keeps the change.
      await page.reload();
      await page.getByRole('button', { name: 'Cadeaubon', exact: true }).first().click();
      await expect(page.getByLabel('Omschrijving')).toHaveValue('Voor een avond aan de gracht');
      await console.check();
    });

    test('settings: a shared package booked with this location’s own type (DR-174 h)', async ({ page }) => {
      test.skip(isPhone(width), 'not offered on a phone (DR-142)');
      const console = watch(page);
      await fresh(page);
      await page.goto(`${BASE}/settings/gcards`);
      await page.getByRole('button', { name: 'Proeverij alle vestigingen' }).click();
      const select = page.getByLabel('Reserveringstype voor deze vestiging');
      await expect(select.locator('option:checked')).toHaveText('Chef’s menu');
      await settled(page);
      await page.screenshot({ path: `${SHOTS}/shared-package-type-${width}.png` });
      await select.selectOption({ label: 'Geen — gewone tafel' });
      await page.getByRole('button', { name: 'Type opslaan' }).click();
      await expect(page.getByText('Het reserveringstype voor deze vestiging is opgeslagen.')).toBeVisible();
      await page.reload();
      await page.getByRole('button', { name: 'Proeverij alle vestigingen' }).click();
      await expect(page.getByLabel('Reserveringstype voor deze vestiging').locator('option:checked')).toHaveText(
        'Geen — gewone tafel',
      );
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
      // DR-174 h: head office's switch on its shared package.
      await page.getByRole('button', { name: 'Proeverij alle vestigingen' }).click();
      await expect(
        page.getByRole('switch', { name: 'Vestigingen mogen een eigen reserveringstype koppelen' }),
      ).toHaveAttribute('aria-checked', 'true');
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

    test('the online shop: pay in the test checkout, the card is issued', async ({ page }) => {
      const console = watch(page);
      await fresh(page);
      await page.goto('/shop/de-gouden-lepel');
      await expect(page.getByRole('heading', { name: 'Cadeaubonnen van De Gouden Lepel' })).toBeVisible();
      await expect(page.getByRole('note')).toHaveText('Testomgeving — er wordt niet echt betaald.');
      // The product by its radio: the generated terms (DR-174 e) name it too.
      await expect(page.getByRole('radio', { name: /Groepsbon alle vestigingen/ })).toBeVisible();
      await expect(
        // Both shared products of the seed (DR-174 h added the shared package).
        page
          .getByTestId('gc-terms')
          .getByText(/Groepsbon alle vestigingen, Proeverij alle vestigingen: te gebruiken in al onze vestigingen/),
      ).toBeVisible();
      await expect(page.getByTestId('gc-terms-extra')).toHaveText('Niet inwisselbaar voor contant geld.');
      await page
        .getByRole('radio', { name: /Cadeaubon/ })
        .first()
        .click();
      await page
        .getByRole('button', { name: /€\s50,00/ })
        .first()
        .click();
      await page.getByLabel('Je naam').fill(`Online Koper ${width}`);
      await page.getByLabel('Je e-mailadres').fill('koper@example.invalid');
      await page.getByRole('checkbox', { name: /Ik ga akkoord met de voorwaarden/ }).check();
      await page.screenshot({ path: `${SHOTS}/shop-${width}.png`, fullPage: true });
      await page.getByRole('button', { name: 'Betalen' }).click();
      await expect(page).toHaveURL(/\/shop\/de-gouden-lepel\/order\/[A-Za-z0-9_-]{43}\?simulated=1$/);
      await expect(page.getByRole('heading', { name: 'Testbetaling' })).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/test-checkout-${width}.png`, fullPage: true });
      await page.getByRole('button', { name: 'Betaling gelukt' }).click();
      await expect(page.getByRole('heading', { name: 'Je bon is verstuurd' })).toBeVisible({ timeout: 10_000 });
      await expect(page.getByText(/k\*\*\*@example\.invalid/)).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/shop-issued-${width}.png`, fullPage: true });
      await console.check();
      if (isPhone(width)) return; // the staff gift card list is not offered on a phone (DR-142)
      await page.goto(`${BASE}/gift-cards`);
      await expect(page.getByText(`Online Koper ${width}`)).toBeVisible();
      await page.getByText(`Online Koper ${width}`).click();
      await expect(page.getByText('Online betaald').first()).toBeVisible();
      await console.check();
    });

    test('refund: the seeded online card, and a used one refused', async ({ page }) => {
      test.skip(isPhone(width), 'not offered on a phone (DR-142)');
      const console = watch(page);
      await fresh(page);
      await page.goto(`${BASE}/gift-cards`);
      await page.getByText('Lisa Vos').click();
      await page.getByLabel('Reden van de terugbetaling').fill('Gast zag af van de aankoop');
      await page.getByRole('button', { name: 'Terugbetalen', exact: true }).last().click();
      await expect(page.getByText('De bon is terugbetaald en geannuleerd.')).toBeVisible();
      await expect(page.getByRole('dialog').getByText('Geannuleerd', { exact: true }).first()).toBeVisible();
      await settled(page);
      await page.screenshot({ path: `${SHOTS}/refunded-${width}.png` });
      await console.check();

      // A used online card: buy one in the shop, redeem part of it, then the refund
      // answers 409 in the API's error envelope.
      const answer = await page.evaluate(
        async ({ api, product }) => {
          const post = (path: string, body: unknown) =>
            fetch(`/api${path}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
              body: JSON.stringify(body),
            }).then((r) => r.json().then((json: unknown) => ({ status: r.status, json })));
          const shop = '/public/shop/de-gouden-lepel';
          const order = await post(`${shop}/orders`, {
            productId: product,
            amountCents: 5000,
            buyerName: 'Gebruikte Bon',
            buyerEmail: 'gebruikt@example.invalid',
            termsAccepted: true,
          });
          const token = (order.json as { orderToken: string }).orderToken;
          await post(`${shop}/orders/${token}/simulate`, { outcome: 'paid' });
          const list = (await fetch(`/api${api}/gift-cards?q=Gebruikte`).then((r) => r.json())) as {
            items: { id: string }[];
          };
          const card = list.items[0]!.id;
          await post(`${api}/gift-cards/${card}/redemptions`, { amountCents: 1000 });
          return post(`${api}/gift-cards/${card}/refund`, { reason: 'Test', version: 2 });
        },
        { api: API, product: GIFT_PRODUCT },
      );
      expect(answer).toMatchObject({
        status: 409,
        json: { error: { type: 'conflict', code: 'GIFT_CARD_REFUND_USED' } },
      });
    });

    test('the shop switch: off closes the public shop', async ({ page }) => {
      const console = watch(page);
      await fresh(page);
      await page.goto('/shop/de-gouden-lepel');
      const shop = await page.evaluate(async (api) => {
        const switchNow = (await fetch(`/api${api}/gift-card-shop`).then((r) => r.json())) as { version: number };
        await fetch(`/api${api}/gift-card-shop`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled: false, version: switchNow.version }),
        });
        return fetch('/api/public/shop/de-gouden-lepel').then((r) => r.json());
      }, API);
      expect(shop).toMatchObject({ open: false, products: [] });
      await page.reload();
      await expect(page.getByRole('heading', { name: 'De webshop is nu niet beschikbaar', level: 1 })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Naar de reserveringspagina' })).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/shop-closed-${width}.png`, fullPage: true });
      await console.check();
    });

    test('marketing: campaign list, composer with the no-reply warning, preview, test send, results', async ({
      page,
    }) => {
      test.skip(isPhone(width), 'not offered on a phone (DR-142)');
      // Several screens, a frame and full-page shots in one walk: more than the default 30 s on a busy machine.
      test.slow();
      const console = watch(page);
      await fresh(page);
      await page.goto(`${BASE}/marketing`);
      await expect(page.getByRole('heading', { name: 'Marketing', level: 1 })).toBeVisible();
      await expect(page.getByRole('tab', { name: 'Campagnes' })).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByTestId('mkt-sender-warning')).toContainText('no-reply-adres');
      await expect(page.getByText('Valentijnsdiner')).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/marketing-list-${width}.png`, fullPage: true });

      await page.getByRole('button', { name: 'Kerstmenu 2026' }).click();
      const panel = page.getByRole('dialog', { name: 'Campagne' });
      await expect(panel.getByTestId('mkt-sender-warning')).toContainText('De Gouden Lepel via Guestit');
      await expect(panel.getByTestId('mkt-count')).toContainText('van');
      await settled(page);
      await page.screenshot({ path: `${SHOTS}/marketing-composer-${width}.png` });

      await panel.getByRole('tab', { name: 'Voorbeeld en test' }).click();
      const frame = page.frameLocator('iframe.mkt-preview');
      await expect(frame.getByRole('heading', { name: 'Kerst bij De Gouden Lepel' })).toBeVisible();
      await panel.getByRole('button', { name: 'Stuur test naar mij' }).click();
      await expect(panel.getByText('Test-e-mail verstuurd naar s***@degoudenlepel.example.')).toBeVisible();
      await settled(page);
      await page.screenshot({ path: `${SHOTS}/marketing-preview-${width}.png` });
      await page.keyboard.press('Escape');

      await page.getByRole('button', { name: 'Najaarskaart' }).click();
      const results = page.getByRole('dialog', { name: 'Campagne' });
      await expect(results.locator('[data-result="reservations"]')).toContainText('18');
      await expect(results.locator('[data-result="clicked"]')).toContainText('57');
      await settled(page);
      await page.screenshot({ path: `${SHOTS}/marketing-results-${width}.png` });
      await console.check();
    });

    test('marketing SMS (P2): composer counter and cost, preview, test to the own number, budget', async ({ page }) => {
      test.skip(isPhone(width), 'not offered on a phone (DR-142)');
      test.slow();
      const console = watch(page);
      await fresh(page);
      await page.goto(`${BASE}/marketing`);
      await page.getByRole('button', { name: 'Oesteravond (sms)' }).click();
      const panel = page.getByRole('dialog', { name: 'Campagne' });
      await expect(panel.getByRole('radio', { name: 'Sms' })).toHaveAttribute('aria-checked', 'true');
      await expect(panel.getByTestId('mkt-sms-counter')).toContainText('1 deel');
      await expect(panel.getByTestId('mkt-sms-cost')).toContainText('gasten × 1 deel');
      await settled(page);
      await page.screenshot({ path: `${SHOTS}/marketing-sms-composer-${width}.png` });

      await panel.getByRole('tab', { name: 'Voorbeeld en test' }).click();
      await expect(panel.getByTestId('mkt-sms-preview')).toContainText('De Gouden Lepel: Hallo Anna');
      await expect(panel.getByTestId('mkt-sms-preview')).toContainText('of antwoord STOP');
      await panel.getByRole('button', { name: 'Stuur test-sms naar mij' }).click();
      await expect(panel.getByText('Sla eerst je eigen mobiele nummer op voor tests.')).toBeVisible();
      await panel.getByLabel('Je eigen mobiele nummer').fill('+31 6 12345678');
      await panel.getByRole('button', { name: 'Nummer opslaan' }).click();
      await expect(panel.getByTestId('mkt-sms-testnumber')).toContainText('5678');
      await panel.getByRole('button', { name: 'Stuur test-sms naar mij' }).click();
      await expect(panel.getByText(/Test-sms verstuurd naar \+316/)).toBeVisible();
      await settled(page);
      await page.screenshot({ path: `${SHOTS}/marketing-sms-preview-${width}.png` });
      await page.keyboard.press('Escape');

      await page.getByRole('tab', { name: 'Sms' }).click();
      await expect(page.getByTestId('mkt-sms-budget')).toContainText('Sms-budget');
      await page.screenshot({ path: `${SHOTS}/marketing-sms-budget-${width}.png`, fullPage: true });
      await console.check();
    });

    test('marketing automations (P3): cards, editor, switch off and on, preview, results', async ({ page }) => {
      test.skip(isPhone(width), 'not offered on a phone (DR-142)');
      test.slow();
      const console = watch(page);
      await fresh(page);
      await page.goto(`${BASE}/marketing`);
      await page.getByRole('tab', { name: 'Automatisch' }).click();
      await expect(page.getByText('Geen bezoek sinds 120 dagen')).toBeVisible();
      await expect(page.getByTestId('mkt-auto-summary-win_back')).toContainText('38 verstuurd, 6 reserveringen');
      await expect(page.getByText(/geen geboortedatum/)).toBeVisible();
      await settled(page);
      await page.screenshot({ path: `${SHOTS}/marketing-automations-${width}.png`, fullPage: true });

      await page.getByRole('button', { name: 'Openen' }).first().click();
      const panel = page.getByRole('dialog', { name: 'Terugkom-bericht' });
      await expect(panel.getByText('Zet het automatische bericht uit om het te wijzigen.')).toBeVisible();
      await panel.getByRole('button', { name: 'Uitzetten' }).click();
      await expect(panel.getByRole('button', { name: 'Aanzetten' })).toBeVisible();
      await panel.getByLabel('Dagen zonder bezoek').fill('90');
      await panel.getByRole('button', { name: 'Wijzigingen opslaan' }).click();
      await expect(panel.getByText('Opgeslagen.')).toBeVisible();
      await settled(page);
      await page.screenshot({ path: `${SHOTS}/marketing-automation-editor-${width}.png` });
      await panel.getByRole('button', { name: 'Aanzetten' }).click();
      await expect(panel.getByRole('button', { name: 'Uitzetten' })).toBeVisible();

      await panel.getByRole('tab', { name: 'Voorbeeld' }).click();
      await expect(panel.getByTestId('mkt-auto-preview-email')).toContainText('We missen je, Sanne');
      await panel.getByRole('tab', { name: 'Resultaten' }).click();
      await expect(panel.locator('[data-result="sent"] .tv')).toHaveText('38');
      await settled(page);
      await page.screenshot({ path: `${SHOTS}/marketing-automation-results-${width}.png` });
      await page.keyboard.press('Escape');
      await expect(page.getByText('Geen bezoek sinds 90 dagen')).toBeVisible();
      await console.check();
    });

    test('marketing: sender settings, an own address verified', async ({ page }) => {
      test.skip(isPhone(width), 'not offered on a phone (DR-142)');
      test.slow();
      const console = watch(page);
      await fresh(page);
      await page.goto(`${BASE}/settings/mkt`);
      await expect(page.getByRole('heading', { name: 'Afzender marketing', level: 1 })).toBeVisible();
      await expect(page.getByTestId('mkt-sender-warning')).toContainText('no-reply-adres');
      await page.screenshot({ path: `${SHOTS}/marketing-settings-${width}.png`, fullPage: true });
      await page.getByLabel('Je eigen afzenderadres').fill('nieuws@degoudenlepel.example');
      await page.getByRole('button', { name: 'Opslaan', exact: true }).click();
      await expect(page.getByTestId('mkt-domain')).toContainText('gst1._domainkey.degoudenlepel.example');
      await page.getByRole('button', { name: 'Verifiëren' }).click();
      await expect(page.getByText('Geverifieerd', { exact: true })).toBeVisible();
      await expect(page.getByTestId('mkt-sender-warning')).toContainText('nieuws@degoudenlepel.example');
      await console.check();
    });

    test('the unsubscribe page of a campaign e-mail', async ({ page }) => {
      const console = watch(page);
      await fresh(page);
      await page.goto('/unsubscribe/DemoAfmeldToken0123456789');
      // DR-175 (i), changed 2026-12-12: opening asks for confirmation; it does not unsubscribe.
      await expect(page.getByRole('heading', { name: 'Afmelden voor nieuws en aanbiedingen' })).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/unsubscribe-confirm-${width}.png`, fullPage: true });
      await page.getByRole('button', { name: 'Afmelden bevestigen' }).click();
      await expect(page.getByRole('heading', { name: 'Je bent afgemeld' })).toBeVisible();
      await expect(page.getByText('E-mails over je eigen reserveringen blijven komen.')).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/unsubscribe-${width}.png`, fullPage: true });
      await console.check();
    });

    test('the short opt-out link of a campaign SMS (P2)', async ({ page }) => {
      const console = watch(page);
      await fresh(page);
      await page.goto('/u/DemoSmsAfmeldToken012345');
      await expect(page.getByRole('heading', { name: 'Afmelden voor sms' })).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/sms-optout-confirm-${width}.png`, fullPage: true });
      await page.getByRole('button', { name: 'Afmelden bevestigen' }).click();
      await expect(
        page.getByText('Je krijgt geen nieuws en aanbiedingen meer per sms van De Gouden Lepel.'),
      ).toBeVisible();
      // DR-176 (product owner decision 2026-12-12): the link stops marketing SMS only; booking SMS keep coming.
      await expect(page.getByText("Sms'jes over je eigen reserveringen blijven komen.")).toBeVisible();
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
