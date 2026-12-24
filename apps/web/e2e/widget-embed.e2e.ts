import { deflateSync } from 'node:zlib';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { signIn } from './support/actions';
import { readEnvironment, sql, startWorker, stopWorker, WEB_BASE_URL } from './support/environment';

// FEAT-021 part (b) end to end, against the real api, worker, storage and
// scanner doubles and database (Chromium, built app; register DR-146, DR-158):
// - AC-4: an image chosen in the editor is checked for viruses and then shows
//   in the preview; a file that is not an image is refused with a message;
//   clicking the logo in the preview opens its field;
// - DR-146: guests get the published image through the public route only;
// - AC-7: the embed code of each placement loads the published widget on a
//   page of an allowed host; a host not on the list cannot frame it.

const env = readEnvironment();
const UTRECHT = env.locations.utrecht;
const ALLOWED = 'http://restaurant.test';
const OTHER = 'http://elders.test';
let slug = '';

// The restaurant's site is played by pages the test serves under their own
// host, while the widget runs on localhost. Chrome's local-network protection
// (a public page may not load from localhost; in production both are public)
// is switched off for this file's browser only — it is not the framing rule
// under test, which is the page's frame-ancestors.
test.use({
  launchOptions: {
    args: [
      '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights',
    ],
  },
});
let worker: number | undefined;

/** A valid 2×2 PNG in one colour (unique per seed, so the upload is never a duplicate). */
function png(seed: number): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes: Buffer) => {
    let c = 0xffffffff;
    for (const b of bytes) c = crcTable[(c ^ b) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(2, 0);
  header.writeUInt32BE(2, 4);
  header[8] = 8;
  header[9] = 2;
  const row = Buffer.from([0, seed & 255, 90, 60, seed & 255, 90, 60]);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat([row, row]))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const reset = async () => {
  await sql(env.ownerUrl, `DELETE FROM widget_design WHERE location_id = $1`, [UTRECHT]);
  await sql(env.ownerUrl, `DELETE FROM widget_embed WHERE location_id = $1`, [UTRECHT]);
};

test.beforeAll(async () => {
  worker = startWorker(env);
  await reset();
  const rows = await sql<{ public_slug: string }>(env.ownerUrl, `SELECT public_slug FROM location WHERE id = $1`, [
    UTRECHT,
  ]);
  slug = rows[0]!.public_slug;
});
// The other suites' booking page goes back to the default design, and nothing may frame it.
test.afterAll(async () => {
  if (worker) stopWorker(worker);
  await reset();
});

async function editor(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext({ locale: 'nl-NL', viewport: { width: 1280, height: 900 } })).newPage();
  await signIn(page, env.people.manager);
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto(`/l/${UTRECHT}/settings/wed`);
  await expect(page.locator('.wde-status')).toBeVisible();
  return page;
}

const loaded = (page: Page, selector: string) =>
  expect
    .poll(() =>
      page
        .locator(selector)
        .first()
        .evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth),
    )
    .toBeGreaterThan(0);

test('images: upload, virus check, preview, direct editing and public delivery (AC-4, DR-146)', async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await editor(browser);
  await page.getByRole('tab', { name: 'Huisstijl' }).click();
  const field = page.getByRole('group', { name: 'Logo-afbeelding' });

  // A file that only pretends to be an image is refused by the server, with a message.
  await field.getByLabel('Uploaden').setInputFiles({
    name: 'logo.png',
    mimeType: 'image/png',
    buffer: Buffer.from('<!doctype html><script>alert(1)</script>'),
  });
  await expect(field.getByRole('alert')).toHaveText('Alleen JPEG-, PNG- en WebP-afbeeldingen.');

  await field.getByLabel('Uploaden').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: png(7) });
  // Checked for viruses by the worker, then shown in the preview.
  const logo = page.locator('.wde-preview .pub-logo img');
  await expect(logo).toBeVisible({ timeout: 30_000 });
  await loaded(page, '.wde-preview .pub-logo img');
  await expect(field.getByText(/Wordt op virussen gecontroleerd/)).toHaveCount(0);

  // The top photo: a variant with a photo shows a place to add one; a click on it opens the field.
  // FEAT-024 (DR-161 ao): the top photo is a switch in Layout (prototype "Bovenfoto").
  await page.getByRole('tab', { name: 'Indeling' }).click();
  await page.getByRole('switch', { name: 'Bovenfoto tonen' }).click();
  await page.getByRole('tab', { name: 'Teksten' }).click();
  await page.locator('.wde-preview').getByRole('button', { name: 'Foto bovenaan wijzigen' }).click();
  await expect(page.getByRole('tab', { name: 'Indeling' })).toHaveAttribute('aria-selected', 'true');
  const photoField = page.getByRole('group', { name: 'Foto bovenaan' });
  await expect(photoField).toBeFocused();
  await photoField.getByLabel('Uploaden').setInputFiles({ name: 'zaal.png', mimeType: 'image/png', buffer: png(9) });
  await expect(page.locator('.wde-preview .pub-top img')).toBeVisible({ timeout: 30_000 });

  // The logo opens its own field.
  await page.getByRole('tab', { name: 'Teksten' }).click();
  await page.locator('.wde-preview').getByRole('button', { name: 'Logo wijzigen' }).click();
  await expect(page.getByRole('group', { name: 'Logo-afbeelding' })).toBeFocused();

  // Guests see nothing of it until Publish; then the images come from the public route.
  const guest = await (await browser.newContext({ locale: 'nl-NL' })).newPage();
  await guest.goto(`/book/${slug}`);
  await expect(guest.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(guest.locator('.pub-logo img')).toHaveCount(0);
  await expect(page.locator('.wde-status')).toHaveText('Concept opgeslagen · nog niet gepubliceerd');
  await page.getByRole('button', { name: 'Publiceren' }).click();
  await expect(page.locator('.wde-status')).toHaveText(/^Gepubliceerd /);
  await guest.reload();
  await expect(guest.locator('.pub-logo img')).toHaveAttribute('src', new RegExp(`^/api/public/book/${slug}/images/`));
  await loaded(guest, '.pub-logo img');
  await loaded(guest, '.pub-top img');
  const src = await guest.locator('.pub-logo img').getAttribute('src');
  const response = await guest.request.get(src!);
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toBe('image/png');
  expect(response.headers()['x-content-type-options']).toBe('nosniff');
  await guest.context().close();
  await page.context().close();
});

/** A page of the restaurant's own site, served by the test under its host, with the embed code pasted in. */
async function site(
  browser: Browser,
  origin: string,
  code: string,
  viewport = { width: 1280, height: 900 },
): Promise<Page> {
  const page = await (await browser.newContext({ locale: 'nl-NL', viewport })).newPage();
  await page.route(`${origin}/**`, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html lang="nl"><head><title>Restaurant</title></head><body>
        <h1>Welkom bij ons restaurant</h1>${code}<p>Onderaan de pagina</p></body></html>`,
    }),
  );
  await page.goto(`${origin}/`);
  return page;
}

test('the embed code of each placement loads the published widget on an allowed site only (AC-7, DR-158)', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const page = await editor(browser);
  // FEAT-024 (DR-161 ao): placement and code are under "More settings", as in the prototype.
  await page.getByRole('button', { name: 'Meer instellingen' }).click();
  await page.getByLabel('Website toevoegen').fill('restaurant.test');
  await page.getByRole('button', { name: 'Toevoegen' }).click();
  await page.getByRole('button', { name: 'Websites opslaan' }).click();
  await expect(page.getByRole('button', { name: 'Websites opslaan' })).toHaveCount(0);

  const codes: Record<string, string> = {};
  for (const [placement, button] of [
    ['floating', 'Zwevende knop'],
    ['own_button', 'Achter je eigen knop'],
    ['embedded', 'Ingebed op de pagina'],
  ] as const) {
    await page.getByRole('button', { name: new RegExp(`^${button}`) }).click();
    const code = (await page.locator('.wde-code').textContent())!;
    expect(code).toContain(`src="${WEB_BASE_URL}/embed.js"`);
    expect(code).toContain(`data-placement="${placement}"`);
    codes[placement] = code;
  }
  // Publish (the placement and the label follow Publish; the code itself names its placement).
  // FEAT-024 (DR-161 ao): the floating button's text is asked with the floating placement (prototype).
  await page.getByRole('button', { name: /^Zwevende knop/ }).click();
  await page.getByLabel('Tekst op de zwevende knop').fill('Reserveer nu');
  await expect(page.locator('.wde-status')).toHaveText('Concept opgeslagen · nog niet gepubliceerd');
  await page.getByRole('button', { name: 'Publiceren' }).click();
  await expect(page.locator('.wde-status')).toHaveText(/^Gepubliceerd /);
  await page.context().close();

  const bookingIn = (p: Page) =>
    p.frameLocator('iframe[data-guestit-frame]').getByRole('button', { name: /^(Verder|Kies een tijd)/ });

  // Floating: a button in the corner, with the published label, opens the widget in a panel.
  const floating = await site(browser, ALLOWED, codes.floating!);
  const open = floating.getByRole('button', { name: 'Reserveer nu' });
  await expect(open).toBeVisible();
  await open.click();
  await expect(floating.getByRole('dialog')).toBeVisible();
  await expect(bookingIn(floating)).toBeVisible();
  await floating.keyboard.press('Escape');
  await expect(floating.getByRole('dialog')).toHaveCount(0);
  await expect(open).toBeFocused();
  await floating.context().close();

  // Behind the site's own button.
  const own = await site(browser, ALLOWED, codes.own_button!);
  // The site's own button (the code's example button carries the label at the time it was copied).
  await own.locator('[data-guestit-open]').click();
  await expect(bookingIn(own)).toBeVisible();
  await own.context().close();

  // Embedded in the page: the frame takes the widget's height, between the page's own text.
  const inline = await site(browser, ALLOWED, codes.embedded!);
  await expect(bookingIn(inline)).toBeVisible();
  await expect
    .poll(async () => (await inline.locator('iframe[data-guestit-frame]').boundingBox())?.height ?? 0)
    .not.toBe(640);
  await inline.context().close();

  // A site that is not on the list: the browser refuses to show the widget there.
  const elsewhere = await site(browser, OTHER, codes.embedded!);
  const frame = elsewhere.locator('iframe[data-guestit-frame]');
  await expect(frame).toBeAttached();
  await elsewhere.waitForTimeout(2000);
  await expect(bookingIn(elsewhere)).toHaveCount(0);
  await elsewhere.context().close();

  // The page itself carries the list as its frame-ancestors; the ordinary booking page still may not be framed.
  const direct = await browser.newContext();
  const embedPage = await (await direct.newPage()).goto(`/embed/${slug}`);
  expect(embedPage!.headers()['content-security-policy']).toContain('frame-ancestors restaurant.test');
  expect(embedPage!.headers()['x-frame-options']).toBeUndefined();
  const bookPage = await (await direct.newPage()).goto(`/book/${slug}`);
  expect(bookPage!.headers()['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(bookPage!.headers()['x-frame-options']).toBe('DENY');
  await direct.close();
});

test('the panel opens by itself once per visit, switched apart for a computer and a phone (DR-204)', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const PHONE = { width: 390, height: 844 };
  const page = await editor(browser);
  await page.getByRole('button', { name: 'Meer instellingen' }).click();
  await page.getByRole('button', { name: /^Zwevende knop/ }).click();
  const code = (await page.locator('.wde-code').textContent())!;
  const desktop = page.getByRole('switch', { name: 'Automatisch openen: Op computer' });
  const mobile = page.getByRole('switch', { name: 'Automatisch openen: Op mobiel' });
  const publish = async () => {
    await expect(page.locator('.wde-status')).toHaveText('Concept opgeslagen · nog niet gepubliceerd');
    await page.getByRole('button', { name: 'Publiceren' }).click();
    await expect(page.locator('.wde-status')).toHaveText(/^Gepubliceerd /);
  };
  const stays = async (guest: Page) => {
    await expect(guest.locator('.gi-launch.gi-in')).toBeVisible();
    await guest.waitForTimeout(2000);
    await expect(guest.getByRole('dialog')).toHaveCount(0);
  };

  // Not switched on: closed.
  const before = await site(browser, ALLOWED, code);
  await stays(before);
  await before.context().close();

  await desktop.click();
  await page.getByLabel('Niet openen op deze pagina’s').fill('menukaart');
  await publish();

  // A computer: open without a click; closed by the guest, it stays closed on the next page.
  const wide = await site(browser, ALLOWED, code);
  await expect(wide.getByRole('dialog')).toBeVisible();
  await wide.getByRole('button', { name: 'Sluiten' }).click();
  await expect(wide.getByRole('dialog')).toHaveCount(0);
  await wide.goto(`${ALLOWED}/contact`);
  await stays(wide);
  await wide.context().close();

  // The menu page stays closed and does not use up the visit.
  const context = await browser.newContext({ locale: 'nl-NL', viewport: { width: 1280, height: 900 } });
  const card = await context.newPage();
  await card.route(`${ALLOWED}/**`, (route) =>
    route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="nl"><body>${code}</body></html>` }),
  );
  await card.goto(`${ALLOWED}/menukaart/diner`);
  await stays(card);
  await card.goto(`${ALLOWED}/`);
  await expect(card.getByRole('dialog')).toBeVisible();
  await context.close();

  // A phone has its own switch.
  const small = await site(browser, ALLOWED, code, PHONE);
  await stays(small);
  await small.context().close();
  await mobile.click();
  await desktop.click();
  await publish();
  const phone = await site(browser, ALLOWED, code, PHONE);
  await expect(phone.getByRole('dialog')).toBeVisible();
  await phone.context().close();
  const wideOff = await site(browser, ALLOWED, code);
  await stays(wideOff);
  await wideOff.context().close();
  await page.context().close();
});
