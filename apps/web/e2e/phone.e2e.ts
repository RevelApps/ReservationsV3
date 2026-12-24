import { createHmac } from 'node:crypto';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { signIn } from './support/actions';
import { MESSAGING_WEBHOOK_SECRET, readEnvironment, sql } from './support/environment';

// FEAT-017 end to end, against the real api and database, in Chromium at phone
// sizes. Real iPhones (AC-2, AC-3 in Safari and Chrome) stay a manual check
// (register DR-134): headless browsers have no toolbars.
// - AC-1: at 320, 360, 390 and 430 px only Today, Bookings, Messages and Reports
//   are offered, with no sideways scroll and targets of at least 44 px; a deep
//   link to Settings opens Today.
// - Bookings: fourteen days, the day as Calendar and as Tables with the same
//   reservations (AC-5); after scrolling, the list sits right under the
//   navigation and its last row is fully in view (AC-4); a reservation opens
//   full screen and closing it keeps the scroll position (item 4).
// - AC-6 (landscape): a phone held sideways shows the upright message; upright
//   again, the screen is as it was.
// - Messages: a guest's text arrives through the signed provider webhook, the
//   manager reads it and replies; the reply is in the conversation and queued
//   as a staff_reply notification.
// Afterwards the reservations are cancelled and SMS is off again in Utrecht.

const env = readEnvironment();
const UTRECHT = env.locations.utrecht;
const run = Date.now().toString(36);
const PHONE = `+3165${String(Date.now() % 10_000_000).padStart(7, '0')}`;
const GUEST = `Fenna Telefoon ${run}`;
// Day 81 ahead: no other suite books there.
const DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(Date.now() + 81 * 86_400_000);
const ids: string[] = [];

test.beforeAll(async () => {
  await sql(env.ownerUrl, 'UPDATE location SET sms_enabled = true WHERE id = $1', [UTRECHT]);
});
test.afterAll(async () => {
  await sql(env.ownerUrl, 'UPDATE location SET sms_enabled = false WHERE id = $1', [UTRECHT]);
  if (ids.length) {
    await sql(
      env.ownerUrl,
      `UPDATE reservation SET booking_status = 'cancelled', cancelled_at = now() WHERE id = ANY($1::uuid[])`,
      [ids],
    );
    await sql(
      env.ownerUrl,
      'DELETE FROM table_occupancy o USING table_assignment a WHERE a.id = o.assignment_id AND a.reservation_id = ANY($1::uuid[])',
      [ids],
    );
  }
});

async function open(browser: Browser, viewport: { width: number; height: number }, touch = false) {
  const context = await browser.newContext({ locale: 'nl-NL', viewport, hasTouch: touch, isMobile: touch });
  const page = await context.newPage();
  await signIn(page, env.people.manager);
  await expect(page).not.toHaveURL(/\/login/);
  return page;
}

/** Reservations through the real API as the signed-in manager. */
function book(page: Page, times: string[], guest: { name: string; phone?: string }): Promise<string[]> {
  return page.evaluate(
    async ({ location, date, times, guest }) => {
      const csrf = decodeURIComponent(document.cookie.match(/__Host-guestit_csrf=([^;]+)/)?.[1] ?? '');
      const me = (await (await fetch('/api/me')).json()) as { memberships: { organisationId: string | null }[] };
      const org = me.memberships.find((m) => m.organisationId)!.organisationId!;
      const base = `/api/orgs/${org}/locations/${location}`;
      const floor = (await (await fetch(`${base}/floor?date=${date}`)).json()) as { zones: { id: string }[] };
      const made: string[] = [];
      for (const [i, time] of times.entries()) {
        const res = await fetch(`${base}/reservations`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() },
          body: JSON.stringify({
            date,
            time,
            partySize: 2,
            channel: 'counter',
            source: 'phone',
            seat: { type: 'zone', id: floor.zones[0]!.id },
            guest: i === 0 ? guest : { name: `${guest.name} ${i + 1}` },
            language: 'nl',
          }),
        });
        if (res.status !== 201) throw new Error(`booking: ${res.status} ${await res.text()}`);
        made.push(((await res.json()) as { reservation: { id: string } }).reservation.id);
      }
      return made;
    },
    { location: UTRECHT, date: DATE, times, guest },
  );
}

const noSidewaysScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test('a phone offers four destinations, at every phone width (AC-1)', async ({ browser }) => {
  for (const width of [320, 360, 390, 430]) {
    const page = await open(browser, { width, height: 760 });
    await page.goto(`/l/${UTRECHT}/today`);
    const nav = page.getByRole('navigation', { name: 'Hoofdmenu' });
    await expect(nav.getByRole('link')).toHaveText(['Vandaag', 'Boekingen', 'Berichten', 'Rapportage']);
    for (const box of await nav
      .getByRole('link')
      .evaluateAll((links) => links.map((l) => l.getBoundingClientRect().toJSON() as DOMRect))) {
      expect(box.width, `width at ${width}px`).toBeGreaterThanOrEqual(44);
      expect(box.height, `height at ${width}px`).toBeGreaterThanOrEqual(44);
    }
    expect(await noSidewaysScroll(page), `sideways scroll at ${width}px`).toBe(true);
    await nav.getByRole('link', { name: 'Boekingen' }).click();
    await expect(page.getByRole('list', { name: 'De komende 14 dagen' })).toBeVisible();
    expect(await noSidewaysScroll(page), `sideways scroll on Bookings at ${width}px`).toBe(true);
    await page.goto(`/l/${UTRECHT}/settings/general`);
    await expect(page).toHaveURL(new RegExp(`/l/${UTRECHT}/today$`));
    await page.context().close();
  }
});

test('Bookings: Calendar and Tables, scrolling, the full-screen reservation (AC-4, AC-5)', async ({ browser }) => {
  const page = await open(browser, { width: 390, height: 600 });
  await page.goto(`/l/${UTRECHT}/today`);
  ids.push(...(await book(page, ['18:00', '18:30', '19:00', '19:30', '20:00'], { name: `Lijst ${run}` })));
  await page.goto(`/l/${UTRECHT}/reservations?date=${DATE}`);
  const calendar = page.getByRole('region', { name: 'Lijst' });
  await expect(calendar.getByText(`Lijst ${run}`, { exact: true })).toBeVisible();
  const inCalendar = await calendar
    .locator('[data-reservation]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-reservation')).sort());
  expect(inCalendar).toEqual(expect.arrayContaining([...ids].sort()));

  // AC-4: scrolled down, the header has gone under the navigation and the last row is fully in view.
  // OS-002: the screens scroll in Book's work area inside the shell's #main.
  const main = page.locator('#main > .work-main');
  await main.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  // OS-002: the top bar of the shell; the menu itself is the tab bar at the bottom on a phone.
  const navBottom = await page.locator('header.g1s-top').evaluate((el) => el.getBoundingClientRect().bottom);
  const headBottom = await page.locator('.pb-head').evaluate((el) => el.getBoundingClientRect().bottom);
  expect(headBottom).toBeLessThanOrEqual(navBottom);
  const last = calendar.locator('[data-reservation]').last();
  const lastBox = (await last.boundingBox())!;
  expect(lastBox.y + lastBox.height).toBeLessThanOrEqual(600);

  // Item 4: the reservation opens full screen; closing it keeps the scroll position.
  const before = await main.evaluate((el) => el.scrollTop);
  await last.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const dialogBox = (await dialog.boundingBox())!;
  expect(dialogBox.width).toBeGreaterThanOrEqual(389);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(await main.evaluate((el) => el.scrollTop)).toBe(before);

  // Tables (DR-206): tiles of one size, per zone and hour; who has no table is under them.
  await main.evaluate((el) => el.scrollTo(0, 0));
  const views = page.getByRole('group', { name: 'Weergave' });
  const place = await views.boundingBox();
  await page.getByRole('button', { name: 'Tafels', exact: true }).click();
  const tables = page.getByRole('region', { name: 'Tafels', exact: true });
  await expect(tables).toBeVisible();
  expect(await views.boundingBox()).toEqual(place);
  const loose = tables.getByRole('region', { name: 'Nog zonder tafel' });
  expect(
    await loose
      .locator('[data-reservation]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('data-reservation')).sort()),
  ).toEqual(expect.arrayContaining([...ids].sort()));
  const sizes = await tables.locator('.pt-tile').evaluateAll((els) => [...new Set(els.map((el) => el.clientHeight))]);
  expect(sizes).toHaveLength(1);
  expect(await noSidewaysScroll(page)).toBe(true);
});

test('a new reservation: one short screen, a photo goes along and is on the card (DR-205)', async ({ browser }) => {
  for (const [width, height] of [
    [320, 568],
    [390, 844],
  ] as const) {
    const page = await open(browser, { width, height }, true);
    await page.goto(`/l/${UTRECHT}/reservations?date=${DATE}`);
    await page.getByRole('button', { name: 'Nieuwe reservering' }).click();
    const form = page.getByRole('dialog', { name: 'Nieuwe reservering' });
    await expect(form.getByRole('status')).toHaveText(/^\d\d:\d\d–/);
    const box = (await form.boundingBox())!;
    expect([box.x, box.y, box.width, box.height]).toEqual([0, 0, width, height]);
    const save = form.getByRole('button', { name: 'Opslaan', exact: true });
    const before = (await save.boundingBox())!;
    expect(before.y + before.height).toBeLessThanOrEqual(height);
    expect(await form.locator('.qp-body').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    // Nothing moves the button: not an error, not an unfolded row.
    await save.click();
    await expect(form.getByRole('status')).toHaveText('Vul een naam in.');
    await form.getByRole('button', { name: /^E-mail en arrangement/ }).click();
    expect(await save.boundingBox()).toEqual(before);
    await form.getByRole('button', { name: /^E-mail en arrangement/ }).click();
    const name = `Foto ${width} ${run}`;
    await form.getByLabel('Naam', { exact: true }).fill(name);
    await form.locator('input[type="file"]').setInputFiles({
      name: 'zaal.png',
      mimeType: 'image/png',
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64',
      ),
    });
    await page.screenshot({ path: `test-results/dr205-new-${width}.png` });
    await save.click();
    const card = page.getByRole('region', { name });
    await expect(card.getByTestId('reservation-files')).toContainText('zaal.png');
    await page.screenshot({ path: `test-results/dr205-card-${width}.png` });
    ids.push(new URL(page.url()).searchParams.get('r')!);
    await page.context().close();
  }
});

test('Tables: a free tile books there at the hour shown, and the tile then shows the guest (DR-206)', async ({
  browser,
}) => {
  for (const [width, height] of [
    [320, 568],
    [390, 844],
  ] as const) {
    const page = await open(browser, { width, height }, true);
    await page.goto(`/l/${UTRECHT}/reservations?date=${DATE}&view=tables`);
    await page.getByRole('button', { name: '17:00', exact: true }).click();
    await expect(page.getByText(/vrij om 17:00$/)).toBeVisible();
    const tile = page.locator('.pt-tile:not(.full)').first();
    const label = (await tile.getAttribute('data-label'))!;
    await tile.click();
    const form = page.getByRole('dialog', { name: 'Nieuwe reservering' });
    await expect(form.getByRole('button', { name: new RegExp(`^Tafel ${label} `) })).toBeVisible();
    await expect(form.getByRole('status')).toHaveText(/^17:00–/);
    await form.getByLabel('Naam', { exact: true }).fill(`Tegel ${width}`);
    await form.getByRole('button', { name: 'Opslaan', exact: true }).click();
    const card = page.getByRole('region', { name: `Tegel ${width}` });
    await expect(card).toBeVisible();
    ids.push(new URL(page.url()).searchParams.get('r')!);
    await page.keyboard.press('Escape');
    const full = page.locator(`.pt-tile[data-label="${label}"]`);
    await expect(full).toContainText(`Tegel ${width}`);
    await expect(full).toContainText('Verwacht');
    expect(await noSidewaysScroll(page)).toBe(true);
    await expect(page.locator('.toast')).toHaveCount(0, { timeout: 15_000 });
    await page.screenshot({ path: `test-results/dr206-tables-${width}.png` });
    await page.goto(`/l/${UTRECHT}/reports`);
    await expect(page.getByRole('list', { name: /./ }).first()).toBeVisible();
    await expect(page.locator('.reportgrid .tile').first()).toBeVisible();
    expect(await noSidewaysScroll(page)).toBe(true);
    await page.screenshot({ path: `test-results/dr206-reports-${width}.png` });
    await page.context().close();
  }
});

test('held sideways, a phone asks to be held upright, and keeps the screen (AC-6)', async ({ browser }) => {
  const page = await open(browser, { width: 390, height: 844 }, true);
  await page.goto(`/l/${UTRECHT}/reservations?date=${DATE}&view=tables`);
  await expect(page.getByRole('region', { name: 'Tafels' })).toBeVisible();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.getByText('Houd je telefoon rechtop om Guestit te gebruiken.')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByText('Houd je telefoon rechtop om Guestit te gebruiken.')).toBeHidden();
  await expect(page.getByRole('region', { name: 'Tafels' })).toBeVisible();
  await expect(page).toHaveURL(/view=tables/);
});

test('a guest’s text arrives in Messages, and the reply is sent (FEAT-014 item 7)', async ({ browser, request }) => {
  const page = await open(browser, { width: 390, height: 844 });
  await page.goto(`/l/${UTRECHT}/today`);
  ids.push(...(await book(page, ['21:00'], { name: GUEST, phone: PHONE })));
  const event = {
    id: `M-${run}`,
    type: 'inbound',
    channel: 'sms',
    from: PHONE,
    text: 'Mogen we een hond meenemen?',
    occurredAt: new Date().toISOString(),
  };
  const raw = JSON.stringify(event);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = `v1=${createHmac('sha256', MESSAGING_WEBHOOK_SECRET).update(`${timestamp}.${raw}`).digest('hex')}`;
  const res = await request.post('/api/integrations/messaging/simulated/webhook', {
    data: raw,
    headers: { 'content-type': 'application/json', 'x-guestit-timestamp': timestamp, 'x-guestit-signature': signature },
  });
  expect(await res.json()).toMatchObject({ outcome: 'applied' });

  await page.reload();
  const nav = page.getByRole('navigation', { name: 'Hoofdmenu' });
  await expect(nav.getByLabel(/ongelezen bericht/)).toBeVisible();
  await nav.getByRole('link', { name: /Berichten/ }).click();
  await page.getByRole('button', { name: new RegExp(GUEST) }).click();
  const conversation = page.getByRole('region', { name: `Gesprek met ${GUEST}` });
  await expect(conversation.getByText('Mogen we een hond meenemen?')).toBeVisible();
  await conversation.getByLabel('Antwoord').fill('Ja, honden zijn welkom.');
  await conversation.getByRole('button', { name: 'Versturen' }).click();
  await expect(conversation.getByText('Ja, honden zijn welkom.')).toBeVisible();
  await expect(page.getByText('Antwoord verstuurd')).toBeVisible();
  await expect(conversation.getByText(/Mila Manager · in de wachtrij/)).toBeVisible();
  const [queued] = await sql<{ template: string; channel: string }>(
    env.ownerUrl,
    `SELECT n.template, n.channel FROM guest_message m JOIN notification n ON n.id = m.notification_id
      WHERE m.location_id = $1 AND m.body = 'Ja, honden zijn welkom.'`,
    [UTRECHT],
  );
  expect(queued).toEqual({ template: 'staff_reply', channel: 'sms' });
  expect(await noSidewaysScroll(page)).toBe(true);
});
