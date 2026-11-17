import { type Browser, expect, type Page, test } from '@playwright/test';
import { mailsTo, readEnvironment, sql, startWorker, stopWorker, WEB_BASE_URL } from './support/environment';

// Block B37 end to end, against the real api, worker and database: the public
// booking page /book/<slug> and the guest's manage page /manage/<token>
// (RES-002, RES-013, RES-014, HQ-007, CAP-009; decisions B7, B10, B17, T11).
// The worker runs only during this file and sends the guest messages to the
// mail catcher. Every test acts from its own client address (X-Forwarded-For
// through the trusted preview proxy), so the per-IP abuse signals of one test
// never reach another; only the captcha test sets them off on purpose.

const env = readEnvironment();
let worker = 0;
let slugs: { utrecht: string; amersfoort: string };

/** A local date in Amsterdam, `days` from now (the e2e locations are in Europe/Amsterdam). */
const amsterdam = (days: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(Date.now() + days * 86_400_000);
const run = Date.now().toString(36);
// Days 30–36 ahead: the staff specs use days 7–14 (env.dates; the busy day is day 14), so these
// bookings never land on a day another spec counts or seeds.
const email = (who: string) => `${who}-${run}@e2e.invalid`;

test.beforeAll(async () => {
  worker = startWorker(env);
  const rows = await sql<{ id: string; public_slug: string }>(
    env.ownerUrl,
    'SELECT id, public_slug FROM location WHERE id = ANY($1)',
    [[env.locations.utrecht, env.locations.amersfoort]],
  );
  slugs = {
    utrecht: rows.find((r) => r.id === env.locations.utrecht)!.public_slug,
    amersfoort: rows.find((r) => r.id === env.locations.amersfoort)!.public_slug,
  };
});

test.afterAll(() => {
  if (worker) stopWorker(worker);
});

async function guestPage(browser: Browser, ip: string, viewport = { width: 1280, height: 900 }) {
  const context = await browser.newContext({ locale: 'nl-NL', viewport, extraHTTPHeaders: { 'X-Forwarded-For': ip } });
  return context.newPage();
}

/** Party and date are preselected by the link; the first free time is taken. */
async function chooseFirstTime(page: Page): Promise<string> {
  const next = page.getByRole('button', { name: /^(Kies een tijd|Choose a time)$/ });
  await expect(next).toBeEnabled();
  await next.click();
  const first = page
    .getByRole('group', { name: /Beschikbare tijden|Available times/ })
    .getByRole('button')
    .first();
  await expect(first).toBeVisible();
  const time = (await first.textContent())!.trim().slice(0, 5);
  await first.click();
  await expect(page.getByRole('heading', { name: /^(Bijna klaar|Almost done)$/, level: 1 })).toBeVisible();
  return time;
}

/** The guest's details; the e2e locations ask for a phone (widget setting, block B22a). */
async function fillGuest(page: Page, name: string, address: string, language: 'nl' | 'en' = 'nl') {
  const t = language === 'nl' ? NL : EN;
  await page.getByLabel(t.name, { exact: true }).fill(name);
  await page.getByLabel(t.email).fill(address);
  const phone = page.getByLabel(t.phone);
  if (await phone.count()) await phone.fill('06 1234 5678');
}

const reservationsOf = (address: string) =>
  sql<{ id: string; booking_status: string; language: string }>(
    env.ownerUrl,
    'SELECT id, booking_status, language FROM reservation WHERE guest_email = $1',
    [address],
  );

/** The decoded text of the newest message to an address (quoted-printable and base64 parts). */
function decoded(raw: string): string {
  const qp = raw
    .replace(/=\r?\n/g, '')
    .replace(/=([0-9A-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  const base64 = [...raw.matchAll(/\r?\n\r?\n([A-Za-z0-9+/=\r\n]{40,})/g)]
    .map((m) => Buffer.from(m[1]!.replace(/\r?\n/g, ''), 'base64').toString('utf8'))
    .join('\n');
  return Buffer.from(`${qp}\n${base64}`, 'latin1').toString('utf8');
}

async function confirmationTo(address: string): Promise<string> {
  let text = '';
  await expect
    .poll(
      () => {
        const mails = mailsTo(address);
        text = mails.length ? decoded(mails[mails.length - 1]!) : '';
        return mails.length;
      },
      { timeout: 30_000 },
    )
    .toBeGreaterThan(0);
  return text;
}

async function lifecycle(browser: Browser, language: 'nl' | 'en', ip: string) {
  const page = await guestPage(browser, ip);
  const address = email(`book-${language}`);
  await page.goto(`/book/${slugs.utrecht}?date=${amsterdam(language === 'nl' ? 30 : 31)}`);
  await expect(page.getByRole('heading', { name: 'Reserveer een tafel', level: 1 })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'nl');
  if (language === 'en') {
    await page.getByRole('button', { name: 'English' }).click();
    await expect(page.getByRole('heading', { name: 'Book a table', level: 1 })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  }
  await chooseFirstTime(page);
  const t = language === 'nl' ? NL : EN;
  await fillGuest(page, language === 'nl' ? 'Sanne de Vries' : 'Sam Smith', address, language);
  await page.getByRole('button', { name: t.confirm }).click();
  await expect(page.getByRole('heading', { name: t.booked, level: 1 })).toBeVisible();

  const [row] = await reservationsOf(address);
  expect(row).toMatchObject({ booking_status: 'confirmed', language });

  // The confirmation arrives in the language the guest used, with the guest's own link.
  const message = await confirmationTo(address);
  expect(message).toContain(t.subject);
  expect(message).toContain(t.greeting);
  const link = new RegExp(`${WEB_BASE_URL}/manage/[A-Za-z0-9_-]{22}`).exec(message)?.[0];
  expect(link, 'manage link in the confirmation').toBeTruthy();

  await page.goto(link!);
  await expect(page.getByRole('heading', { name: t.manageTitle, level: 1 })).toBeVisible();
  await page.getByRole('button', { name: t.cancel }).click();
  await page.getByRole('button', { name: t.yesCancel }).click();
  await expect(page.getByText(t.cancelled)).toBeVisible();
  expect((await reservationsOf(address))[0]!.booking_status).toBe('cancelled');
  await page.context().close();
}

const NL = {
  name: 'Naam',
  email: 'E-mailadres',
  phone: 'Mobiel nummer',
  confirm: 'Reservering bevestigen',
  booked: 'Je tafel is gereserveerd',
  subject: 'Je reservering bij',
  greeting: 'Beste Sanne de Vries',
  manageTitle: 'Je reservering',
  cancel: 'Reservering annuleren',
  yesCancel: 'Ja, annuleren',
  cancelled: 'Je reservering is geannuleerd.',
};
const EN = {
  name: 'Name',
  email: 'Email address',
  phone: 'Mobile number',
  confirm: 'Confirm reservation',
  booked: 'Your table is booked',
  subject: 'Your reservation at',
  greeting: 'Dear Sam Smith',
  manageTitle: 'Your reservation',
  cancel: 'Cancel reservation',
  yesCancel: 'Yes, cancel',
  cancelled: 'Your reservation has been cancelled.',
};

test('a guest books in Dutch: confirmation e-mail in Dutch, manage link, free cancellation (acceptance 1, 6)', async ({
  browser,
}) => {
  await lifecycle(browser, 'nl', '10.37.0.1');
});

test('a guest books in English: confirmation e-mail in English, manage link, free cancellation (acceptance 1, 6)', async ({
  browser,
}) => {
  await lifecycle(browser, 'en', '10.37.0.2');
});

test('a double click on confirm produces one reservation (acceptance 2)', async ({ browser }) => {
  const page = await guestPage(browser, '10.37.0.3');
  const address = email('double');
  await page.goto(`/book/${slugs.utrecht}?date=${amsterdam(32)}`);
  await chooseFirstTime(page);
  await fillGuest(page, 'Dubbel Klik', address);
  await page.getByRole('button', { name: 'Reservering bevestigen' }).dblclick();
  await expect(page.getByRole('heading', { name: 'Je tafel is gereserveerd' })).toBeVisible();
  expect(await reservationsOf(address)).toHaveLength(1);
  await page.context().close();
});

test('an expired hold tells the guest, books nothing and brings fresh times (acceptance 3)', async ({ browser }) => {
  const page = await guestPage(browser, '10.37.0.4');
  const address = email('expired');
  await page.goto(`/book/${slugs.utrecht}?date=${amsterdam(33)}`);
  await chooseFirstTime(page);
  // The guest waits longer than the hold lasts: the hold's time runs out.
  await sql(
    env.ownerUrl,
    `UPDATE capacity_hold SET created_at = now() - interval '20 minutes', expires_at = now() - interval '1 second'
     WHERE location_id = $1 AND consumed_at IS NULL AND released_at IS NULL AND expires_at > now()`,
    [env.locations.utrecht],
  );
  await fillGuest(page, 'Te Laat', address);
  await page.getByRole('button', { name: 'Reservering bevestigen' }).click();
  await expect(page.getByRole('alert')).toContainText('De gekozen tijd wordt niet meer voor je vastgehouden');
  await expect(page.getByRole('group', { name: 'Beschikbare tijden' }).getByRole('button').first()).toBeVisible();
  expect(await reservationsOf(address)).toHaveLength(0);
  await page.context().close();
});

test('a party above the online maximum sends a request without a table (acceptance 4)', async ({ browser }) => {
  const page = await guestPage(browser, '10.37.0.6');
  const address = email('request');
  await page.goto(`/book/${slugs.amersfoort}?date=${amsterdam(30)}&pax=12`);
  await expect(page.getByText(/Groepen van meer dan 10 gasten doen een aanvraag/)).toBeVisible();
  await chooseFirstTime(page);
  await expect(page.getByText(/Je boeking gaat als aanvraag naar het restaurant/)).toBeVisible();
  await fillGuest(page, 'Groot Gezelschap', address);
  await page.getByRole('button', { name: 'Aanvraag versturen' }).click();
  await expect(page.getByRole('heading', { name: 'Je aanvraag is binnen' })).toBeVisible();
  const [row] = await reservationsOf(address);
  expect(row!.booking_status).toBe('request');
  const seats = await sql(
    env.ownerUrl,
    'SELECT 1 FROM table_assignment WHERE reservation_id = $1 AND active AND (table_id IS NOT NULL OR combination_id IS NOT NULL)',
    [row!.id],
  );
  expect(seats).toHaveLength(0);
  await page.context().close();
});

test('on a full date the group’s other locations are linked; there is no unified search (acceptance 5)', async ({
  browser,
}) => {
  const page = await guestPage(browser, '10.37.0.7');
  // No table or combination at Utrecht seats nine, so every date is full for nine guests.
  const date = amsterdam(30);
  await page.goto(`/book/${slugs.utrecht}?date=${date}&pax=9`);
  await expect(page.getByText(/is er online niets vrij voor 9 gasten/)).toBeVisible();
  const sibling = page.getByRole('navigation', { name: 'Onze andere locaties' }).getByRole('link');
  await expect(sibling).toHaveCount(1);
  await expect(sibling).toHaveAttribute('href', `/book/${slugs.amersfoort}?date=${date}&pax=9`);
  await expect(page.getByRole('button', { name: 'Kies een tijd' })).toBeDisabled();
  await sibling.click();
  await expect(page).toHaveURL(new RegExp(`/book/${slugs.amersfoort}\\?`));
  await expect(page.getByText('Noord Amersfoort').first()).toBeVisible();
  await page.context().close();
});

test('an ordinary booking has no captcha; a challenged one completes after the challenge is solved (acceptance 7)', async ({
  browser,
}) => {
  const page = await guestPage(browser, '10.37.0.5');
  const address = email('captcha');
  // Abuse signal: more than five holds and bookings from one address in ten minutes (DR-67). Five
  // writes are recorded and refused for their empty body, so no table is held; the guest's hold is the sixth.
  for (let i = 0; i < 5; i++) {
    const res = await page.request.post(`/api/public/book/${slugs.utrecht}/holds`, {
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      data: {},
    });
    expect(res.status()).toBe(422);
  }
  await page.goto(`/book/${slugs.utrecht}?date=${amsterdam(34)}`);
  const next = page.getByRole('button', { name: 'Kies een tijd' });
  await expect(next).toBeEnabled();
  await next.click();
  await page.getByRole('group', { name: 'Beschikbare tijden' }).getByRole('button').first().click();
  await expect(page.getByRole('heading', { name: 'Bevestig dat je geen robot bent' })).toBeVisible();
  await page.getByRole('button', { name: 'Ik ben geen robot' }).click();
  await expect(page.getByRole('heading', { name: 'Bijna klaar', level: 1 })).toBeVisible();
  await fillGuest(page, 'Geen Robot', address);
  await page.getByRole('button', { name: 'Reservering bevestigen' }).click();
  // The booking is a write from the same address too: the server asks again.
  await page.getByRole('button', { name: 'Ik ben geen robot' }).click();
  await expect(page.getByRole('heading', { name: 'Je tafel is gereserveerd' })).toBeVisible();
  expect(await reservationsOf(address)).toHaveLength(1);
  await page.context().close();
});

test('at 360 px wide and by keyboard alone a guest books; nothing scrolls sideways (acceptance 8)', async ({
  browser,
}) => {
  const page = await guestPage(browser, '10.37.0.8', { width: 360, height: 740 });
  const address = email('keyboard');
  const noSideScroll = async () =>
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.goto(`/book/${slugs.utrecht}?date=${amsterdam(35)}`);
  await expect(page.getByRole('heading', { name: 'Reserveer een tafel' })).toBeVisible();
  await noSideScroll();
  // The calendar: one tab stop, arrow keys move, Enter picks.
  const selected = page.locator('.pub-day[aria-pressed="true"]');
  await expect(selected).toBeVisible();
  await selected.focus();
  await page.keyboard.press('Enter');
  const next = page.getByRole('button', { name: 'Kies een tijd' });
  await expect(next).toBeEnabled();
  await next.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
  await noSideScroll();
  await page.getByRole('group', { name: 'Beschikbare tijden' }).getByRole('button').first().focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Bijna klaar' })).toBeFocused();
  await noSideScroll();
  await page.getByLabel('Naam', { exact: true }).focus();
  await page.keyboard.type('Toets Bord');
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('E-mailadres')).toBeFocused();
  await page.keyboard.type(address);
  if (await page.getByLabel('Mobiel nummer').count()) {
    await page.keyboard.press('Tab');
    await expect(page.getByLabel('Mobiel nummer')).toBeFocused();
    await page.keyboard.type('06 1234 5678');
  }
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Je tafel is gereserveerd' })).toBeVisible();
  await noSideScroll();
  expect(await reservationsOf(address)).toHaveLength(1);
  await page.context().close();
});

test('accessibility: one main landmark and heading, the page language, and every control has a name (acceptance 8)', async ({
  browser,
}) => {
  const page = await guestPage(browser, '10.37.0.9');
  const check = async () => {
    await expect(page.getByRole('main')).toHaveCount(1);
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    const tree = await page.locator('body').ariaSnapshot();
    // A control without an accessible name shows up as a bare role in the snapshot.
    expect(
      tree.split('\n').filter((line) => /- (button|link|textbox|checkbox|radio|spinbutton)\s*:?$/.test(line.trim())),
    ).toEqual([]);
  };
  await page.goto(`/book/${slugs.utrecht}?date=${amsterdam(36)}`);
  await expect(page.getByRole('button', { name: 'Kies een tijd' })).toBeEnabled();
  await check();
  await expect(page.locator('html')).toHaveAttribute('lang', 'nl');
  await chooseFirstTime(page);
  await check();
  await page.goto('/book/bestaat-niet-e2e');
  await expect(page.getByRole('heading', { name: 'Deze reserveringspagina bestaat niet' })).toBeVisible();
  await check();
  await page.context().close();
});
