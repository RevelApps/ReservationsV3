import { expect, type Locator, type Page, test } from '@playwright/test';
import { signIn } from './support/actions';
import { readEnvironment } from './support/environment';

// Moving a booking to another table (owner of De Koncurrent, 2026-12-24) against the real api: hold and
// drag, or "Verplaats", tap the table and agree. The time never changes.

const env = readEnvironment();
const UTRECHT = env.locations.utrecht;
const dateAt = (n: number) =>
  new Date(Date.parse(`${env.dates.flow}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Books through the real API, as the screens do; gives the table's id back. */
async function book(page: Page, date: string, name: string, table: string, partySize = 2) {
  const status = await page.evaluate(
    async ({ location, date, name, table, partySize }) => {
      const csrf = decodeURIComponent(document.cookie.match(/__Host-guestit_csrf=([^;]+)/)?.[1] ?? '');
      const me = (await (await fetch('/api/me')).json()) as { memberships: { organisationId: string | null }[] };
      const org = me.memberships.find((m) => m.organisationId)!.organisationId!;
      const base = `/api/orgs/${org}/locations/${location}`;
      const floor = (await (await fetch(`${base}/floor?date=${date}`)).json()) as {
        tables: { id: string; label: string }[];
      };
      const res = await fetch(`${base}/reservations`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({
          date,
          time: '18:00',
          partySize,
          channel: 'counter',
          source: 'phone',
          guest: { name },
          seat: { type: 'table', id: floor.tables.find((x) => x.label === table)!.id },
        }),
      });
      return res.status;
    },
    { location: UTRECHT, date, name, table, partySize },
  );
  expect(status).toBe(201);
}

async function start(page: Page, date: string) {
  await signIn(page, env.people.host);
  await expect(page).toHaveURL(/\/(l\/[^/]+\/reservations|select-location)/);
  await book(page, date, 'E2E Anna', 'K1');
  await book(page, date, 'E2E Bram', 'S1');
}
const shot = (page: Page, name: string) =>
  process.env.MOVE_SHOTS ? page.screenshot({ path: `${process.env.MOVE_SHOTS}/${name}.png` }) : null;
const middle = async (locator: Locator) => {
  const box = (await locator.boundingBox())!;
  return { x: box.x + Math.min(40, box.width / 2), y: box.y + box.height / 2 };
};
/** A finger: `hold` ms still, then to the target in steps. */
async function touchDrag(page: Page, from: Locator, to: Locator, name?: string, hold = 500) {
  await from.scrollIntoViewIfNeeded();
  const a = await middle(from);
  const b = await middle(to);
  const cdp = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', x: number, y: number) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  await send('touchStart', a.x, a.y);
  await page.waitForTimeout(hold);
  for (let i = 1; i <= 8; i++) await send('touchMove', a.x + ((b.x - a.x) * i) / 8, a.y + ((b.y - a.y) * i) / 8);
  if (name) await shot(page, name);
  await send('touchEnd', b.x, b.y);
}

test('the planner: drag to a free table keeps the time and can be undone; a taken table asks to swap', async ({
  page,
}) => {
  const date = dateAt(28);
  await start(page, date);
  await page.goto(`/l/${UTRECHT}/reservations?date=${date}&view=matrix`);
  const lane = (label: string) => page.getByLabel(new RegExp(`^Tafel ${label},`));
  const anna = page.getByRole('button', { name: /^E2E Anna, 18:00/ });
  const drag = async (to: Locator, name?: string) => {
    const from = await middle(anna);
    const lands = (await to.boundingBox())!;
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 90, from.y + 8, { steps: 3 });
    await page.mouse.move(from.x + 140, lands.y + lands.height / 2, { steps: 6 });
    if (name) await shot(page, name);
    await page.mouse.up();
  };
  await expect(lane('K1')).toContainText('E2E Anna');
  await drag(lane('K2'), 'planner-slepen');
  await expect(page.locator('.toast', { hasText: 'E2E Anna staat nu op tafel K2.' })).toBeVisible();
  await expect(lane('K2')).toContainText('E2E Anna');
  // Dragged sideways too, still 18:00.
  await expect(anna).toBeVisible();
  await page.getByRole('button', { name: 'Ongedaan maken' }).click();
  await expect(lane('K1')).toContainText('E2E Anna');

  await drag(lane('S1'));
  const bar = page.locator('.movebar');
  await expect(bar).toContainText('Wisselen met tafel S1?');
  await shot(page, 'planner-wisselen');
  await bar.getByRole('button', { name: 'Nee' }).click();
  await expect(bar).toHaveCount(0);
  await expect(lane('K1')).toContainText('E2E Anna');
  await drag(lane('S1'));
  await bar.getByRole('button', { name: 'Akkoord' }).click();
  await expect(lane('S1')).toContainText('E2E Anna');
  await expect(lane('K1')).toContainText('E2E Bram');

  // "Verplaats" in the panel, then the table, then agree.
  await anna.click();
  await expect(page.getByRole('button', { name: 'Verplaats' })).toBeVisible();
  await shot(page, 'planner-knop');
  await page.getByRole('button', { name: 'Verplaats' }).click();
  await expect(bar).toContainText('Tik op de nieuwe tafel');
  await lane('K1').click({ position: { x: 5, y: 12 } });
  await expect(bar).toContainText('Wisselen met tafel K1?');
  await lane('K2').click({ position: { x: 5, y: 12 } });
  await expect(bar).toContainText('Verplaatsen naar tafel K2?');
  await bar.getByRole('button', { name: 'Akkoord' }).click();
  await expect(lane('K2')).toContainText('E2E Anna');
  await expect(anna).toBeVisible();
});

test('a phone: "Verplaats" in the panel, and hold and drag; a swipe still scrolls', async ({ browser }) => {
  const date = dateAt(29);
  const context = await browser.newContext({
    locale: 'nl-NL',
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  await start(page, date);
  await page.goto(`/l/${UTRECHT}/reservations?date=${date}`);
  await page.locator('.pb-res', { hasText: 'E2E Anna' }).tap();
  await shot(page, 'telefoon-paneel');
  await page.getByRole('button', { name: 'Verplaats' }).tap();
  const table = (label: string) => page.locator(`.pt-tile[data-label="${label}"]`);
  await expect(page.locator('.movebar')).toContainText('Tik op de nieuwe tafel');
  await table('K2').tap();
  await expect(page.locator('.movebar')).toContainText('Verplaatsen naar tafel K2?');
  await shot(page, 'telefoon-vraag');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Akkoord' }).tap();
  await expect(table('K2')).toContainText('E2E Anna');

  await touchDrag(page, table('K2'), table('K1'), undefined, 0);
  await expect(table('K2')).toContainText('E2E Anna');
  await touchDrag(page, table('K2'), table('K1'), 'telefoon-slepen');
  await expect(table('K1')).toContainText('E2E Anna');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await context.close();
});

test('the floor overview on a tablet: hold and drag, also to another zone', async ({ browser }) => {
  const date = dateAt(30);
  const context = await browser.newContext({
    locale: 'nl-NL',
    viewport: { width: 1180, height: 820 },
    hasTouch: true,
  });
  const page = await context.newPage();
  await start(page, date);
  await page.goto(`/l/${UTRECHT}/floor?date=${date}`);
  const card = (label: string) => page.locator(`.ftcell[data-label="${label}"]`);
  // DR-206: at its hour a booked table shows the guest, also when nobody marked them as arrived.
  await page.getByRole('button', { name: '18:00', exact: true }).click();
  await expect(card('K1')).toContainText('E2E Anna');
  await expect(card('K1')).toContainText('Verwacht');
  await touchDrag(page, card('K1'), card('K2'), 'tafels-slepen');
  await expect(page.locator('.toast', { hasText: 'E2E Anna staat nu op tafel K2.' })).toBeVisible();
  await expect(card('K2')).toContainText('E2E Anna');
  // The same with a mouse: press, move, let go.
  const from = await middle(card('K2'));
  const to = await middle(card('K1'));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x - 20, from.y + 4, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
  await expect(card('K1')).toContainText('E2E Anna');
  await touchDrag(page, card('K1'), card('K2'));
  await expect(card('K2')).toContainText('E2E Anna');

  // To the other zone: rest on its name until it opens.
  const a = await middle(card('K2'));
  const zone = await middle(page.getByRole('button', { name: 'Serre', exact: true }));
  const cdp = await context.newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', p: { x: number; y: number }) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [p] });
  await send('touchStart', a);
  await page.waitForTimeout(500);
  await send('touchMove', { x: a.x, y: a.y - 20 });
  await send('touchMove', zone);
  await expect(card('S2')).toBeVisible();
  const s2 = await middle(card('S2'));
  await send('touchMove', s2);
  await send('touchMove', { x: s2.x + 2, y: s2.y });
  await shot(page, 'tafels-andere-zaal');
  await send('touchEnd', s2);
  await expect(card('S2')).toContainText('18:00');
  await context.close();
});
