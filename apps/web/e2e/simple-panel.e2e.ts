import { expect, type Page, test } from '@playwright/test';
import { signIn } from './support/actions';
import { type Person, readEnvironment, sql } from './support/environment';

// The simple reservation panel and the guests who wait for an answer (DR-202), against the real api:
// a host sees only what they need and accepts a waiting guest from the day itself, also at 390 px.

const env = readEnvironment();
const UTRECHT = env.locations.utrecht;
const DATE = new Date(Date.parse(`${env.dates.flow}T12:00:00Z`) + 21 * 86_400_000).toISOString().slice(0, 10);
const day = `/l/${UTRECHT}/reservations?date=${DATE}`;

async function signedIn(page: Page, person: Person) {
  await signIn(page, person);
  await expect(page).toHaveURL(/\/(l\/[^/]+\/reservations|select-location)/);
}

/** Writes through the real API, as the screens do. */
async function post(page: Page, path: string, body: Record<string, unknown>) {
  const status = await page.evaluate(
    async ({ location, date, path, body }) => {
      const csrf = decodeURIComponent(document.cookie.match(/__Host-guestit_csrf=([^;]+)/)?.[1] ?? '');
      const me = (await (await fetch('/api/me')).json()) as { memberships: { organisationId: string | null }[] };
      const org = me.memberships.find((m) => m.organisationId)!.organisationId!;
      const base = `/api/orgs/${org}/locations/${location}`;
      const floor = (await (await fetch(`${base}/floor?date=${date}`)).json()) as { zones: { id: string }[] };
      // A booking without a table names its zone, as the screens do.
      const seat = path === '/reservations' ? { seat: { type: 'zone', id: floor.zones[0]!.id } } : {};
      const res = await fetch(`${base}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ ...body, ...seat }),
      });
      return res.status;
    },
    { location: UTRECHT, date: DATE, path, body },
  );
  expect(status).toBe(201);
}
const request = (page: Page, name: string, time: string) =>
  post(page, '/reservations', {
    date: DATE,
    time,
    partySize: 2,
    channel: 'counter',
    source: 'phone',
    bookingStatus: 'request',
    guest: { name, phone: '+31612345678' },
  });
const fits = (page: Page, selector: string) =>
  page.locator(selector).evaluate((el) => el.scrollWidth <= el.clientWidth + 1);

test('a host accepts waiting guests from the day and sees the simple panel only', async ({ page }) => {
  await signedIn(page, env.people.host);
  await page.goto(day);
  await expect(page.getByRole('heading', { level: 1 })).toBeAttached();
  await expect(page.getByTestId('day-waiting')).toHaveCount(0);
  await request(page, 'E2E Aanvraag Anna', '18:00');
  await post(page, '/waitlist', {
    businessDate: DATE,
    name: 'E2E Wachtlijst Wim',
    phone: '+31612345679',
    partySize: 2,
    wantedTime: '19:00',
    note: 'Graag bij het raam',
  });
  await page.reload();
  await page.getByRole('button', { name: '2 gasten wachten op antwoord' }).click();
  const card = (name: string) =>
    page.locator('.waitcard').filter({ has: page.getByRole('heading', { level: 2, name, exact: true }) });
  await card('E2E Aanvraag Anna').getByRole('button', { name: 'Accepteren' }).click();
  await expect(page.getByText('E2E Aanvraag Anna is geaccepteerd.')).toBeVisible();
  await card('E2E Wachtlijst Wim').getByRole('button', { name: 'Accepteren' }).click();
  await expect(page.getByText('E2E Wachtlijst Wim is geaccepteerd.')).toBeVisible();

  await page.goto(`${day}&view=list`);
  await page.getByRole('button', { name: 'E2E Wachtlijst Wim', exact: true }).click();
  const panel = page.getByRole('region', { name: 'E2E Wachtlijst Wim' });
  await expect(panel.getByText('Graag bij het raam')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Aangekomen' })).toBeVisible();
  await expect(panel.getByRole('tab')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Geavanceerd' })).toHaveCount(0);
});

test('accepting a party too large for its zone takes a free table elsewhere (RES-014)', async ({ page }) => {
  await signedIn(page, env.people.host);
  await page.goto(day);
  await expect(page.getByRole('heading', { level: 1 })).toBeAttached();
  await request(page, 'E2E Groep Gerda', '20:30');
  // As an online large party: a request without a table, in a zone (Serre, two seats a table) it does not fit in.
  await sql(
    env.ownerUrl,
    `UPDATE reservation SET party_size = 4, zone_id = (SELECT id FROM zone WHERE location_id = $1 AND name = 'Serre')
     WHERE location_id = $1 AND guest_name = 'E2E Groep Gerda'`,
    [UTRECHT],
  );
  await page.reload();
  await page.getByTestId('day-waiting').click();
  const card = page.locator('.waitcard').filter({ hasText: 'E2E Groep Gerda' });
  await expect(card.getByText('4 gasten')).toBeVisible();
  await card.getByRole('button', { name: 'Accepteren' }).click();
  await expect(page.getByText('E2E Groep Gerda is geaccepteerd.')).toBeVisible();
  await page.goto(`${day}&view=list`);
  await expect(page.getByRole('row').filter({ hasText: 'E2E Groep Gerda' })).toContainText(/K[12]/);
});

test('the waiting guests unfold from the button and shrink back into it, as the website widget', async ({ page }) => {
  await signedIn(page, env.people.host);
  await page.goto(day);
  await expect(page.getByRole('heading', { level: 1 })).toBeAttached();
  await request(page, 'E2E Vouw Vera', '17:30');
  await page.reload();
  const button = page.getByTestId('day-waiting');
  const panel = page.getByRole('dialog', { name: 'Wacht op antwoord' });
  const from = (await button.boundingBox())!;
  await button.click();
  await expect(panel).toBeVisible();
  // The motion ends in the whole panel, standing where the button was.
  await expect.poll(() => panel.evaluate((el) => el.getAnimations().length)).toBe(0);
  const to = (await panel.boundingBox())!;
  expect(to.x).toBeLessThanOrEqual(from.x);
  expect(to.y).toBeLessThan(from.y);
  expect(to.x + to.width).toBeGreaterThanOrEqual(from.x + from.width);
  expect(to.y + to.height).toBeGreaterThanOrEqual(from.y + from.height);
  await expect(button).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(button).toBeFocused();
  await button.click();
  await panel.getByRole('button', { name: 'Accepteren' }).click();
  await expect(page.getByText('E2E Vouw Vera is geaccepteerd.')).toBeVisible();
  await panel.getByRole('button', { name: 'Sluiten' }).click();
  await expect(panel).toHaveCount(0);
  await expect(button).toHaveCount(0);
});

test('the planner and the list are no higher than their bookings, unless they fill the screen', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1800 });
  await signedIn(page, env.people.manager);
  for (const view of ['', '&view=list']) {
    await page.goto(`${day}${view}`);
    const field = page.locator('.planbody > :is(.mx-wrap, .listscroll)');
    await expect(field).toBeVisible();
    const empty = () =>
      field.evaluate(
        (el) => el.clientHeight - [...el.children].reduce((n, c) => n + (c as HTMLElement).offsetHeight, 0),
      );
    await expect.poll(empty, `white below the bookings${view}`).toBeLessThanOrEqual(20);
  }
});

test.describe('at 390 × 844', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the waiting button, its cards and the simple panel fit the phone', async ({ page }) => {
    await signedIn(page, env.people.manager);
    await page.goto(day);
    await request(page, 'E2E Telefoon Tess', '20:00');
    await page.reload();
    const button = page.getByRole('button', { name: '1 gast wacht op antwoord' });
    await expect(button).toBeInViewport();
    expect(await fits(page, '.phonebookings')).toBe(true);
    await page.screenshot({ path: 'test-results/simple-panel/1-day.png', animations: 'disabled' });
    await button.click();
    await expect(page.getByRole('button', { name: 'Accepteren' })).toBeInViewport();
    expect(await fits(page, '.waitcards')).toBe(true);
    await page.screenshot({ path: 'test-results/simple-panel/2-waiting.png', animations: 'disabled' });
    await page.getByRole('button', { name: 'Accepteren' }).click();
    await expect(page.getByText('E2E Telefoon Tess is geaccepteerd.')).toBeVisible();

    await page.goto(day);
    await page.locator('.pb-res').filter({ hasText: 'E2E Telefoon Tess' }).click();
    await expect(page.getByRole('button', { name: 'Geavanceerd' })).toBeInViewport();
    expect(await fits(page, '.simpleres')).toBe(true);
    await page.screenshot({ path: 'test-results/simple-panel/3-panel.png', animations: 'disabled' });
    await page.getByRole('button', { name: 'Wijzigen' }).click();
    await expect(page.getByLabel('Tijd')).toBeVisible();
    expect(await fits(page, '.simpleres')).toBe(true);
    await page.screenshot({ path: 'test-results/simple-panel/4-change.png', animations: 'disabled' });
  });
});
