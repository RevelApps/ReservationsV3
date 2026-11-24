import { createHmac } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { type APIRequestContext, type Browser, expect, type Page, test } from '@playwright/test';
import { signIn } from './support/actions';
import { readEnvironment, ROOT, sql } from './support/environment';

// Block B35 end to end, against the real api and database with the simulated
// POS (POS-001; registers DR-03, DR-99). The organisation admin adds a POS
// connection in Settings → Integrations → POS after the password and issues
// its secret, shown once. A simulated POS then sends signed walk-in events:
// one is seated or waits without a table, one names an unknown table and
// waits without a table, one is too old and is rejected, and one with a wrong
// signature is refused without a trace in the log. The event log explains
// each result, and the day list shows the walk-in as "Walk-in · kassa".
// Amersfoort has a service all day, so the walk-ins fit whenever the suite
// runs. Desktop and 390 px, Dutch and English.
//
// With E2E_SCREENSHOTS=1 the steps are also saved under
// docs/implementation/screenshots/b35/ for the product owner's sign-off.

const env = readEnvironment();
const SHOTS = process.env.E2E_SCREENSHOTS === '1';
const OUT = resolve(ROOT, 'docs/implementation/screenshots/b35');
const AMERSFOORT = env.locations.amersfoort;
const admin = env.people.admin;
const run = Date.now().toString(36);
const PROVIDER = `Kassa ${run}`;

test.beforeAll(async () => {
  await sql(
    env.ownerUrl,
    `INSERT INTO location_reservation_settings (organisation_id, location_id, walkins_enabled)
     SELECT organisation_id, id, true FROM location WHERE id = $1
     ON CONFLICT (location_id) DO UPDATE SET walkins_enabled = true`,
    [AMERSFOORT],
  );
  if (SHOTS) mkdirSync(OUT, { recursive: true });
});

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  await page.waitForLoadState('networkidle');
  await page.screenshot({ path: resolve(OUT, `${name}.png`), fullPage: true, animations: 'disabled', caret: 'hide' });
}

async function open(browser: Browser, viewport = { width: 1280, height: 900 }, locale = 'nl-NL') {
  const page = await (await browser.newContext({ locale, viewport })).newPage();
  await signIn(page, admin);
  await expect(page).not.toHaveURL(/\/login/);
  return page;
}

async function confirmPassword(page: Page) {
  const panel = page.getByRole('region', { name: 'Bevestig met je wachtwoord' });
  await expect(panel).toBeVisible();
  await panel.getByLabel('Wachtwoord').fill(admin.password);
  await panel.getByRole('button', { name: 'Bevestigen' }).click();
}

/** What a POS does: the raw JSON, signed with the connection's secret over `<timestamp>.<body>`. */
function send(request: APIRequestContext, endpoint: string, secret: string, event: Record<string, unknown>) {
  const raw = JSON.stringify(event);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = `v1=${createHmac('sha256', secret).update(`${timestamp}.${raw}`).digest('hex')}`;
  return request.post(endpoint, {
    data: raw,
    headers: { 'content-type': 'application/json', 'x-guestit-timestamp': timestamp, 'x-guestit-signature': signature },
  });
}

const walkIn = (n: number, fields: Record<string, unknown> = {}, minutesAgo = 2) => ({
  eventId: `E2E-${run}-${n}`,
  type: 'walk_in',
  occurredAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
  partySize: 2,
  ...fields,
});

let endpoint = '';
let secret = '';

test('the organisation admin connects a POS; signed walk-ins arrive, the log explains each result', async ({
  browser,
  request,
}) => {
  const page = await open(browser);
  await page.goto(`/l/${AMERSFOORT}/settings/pos`);
  await expect(page.getByRole('heading', { name: 'Walk-ins uit de kassa', level: 1 })).toBeVisible();
  await expect(page.getByRole('note')).toContainText('Guestit verandert nooit iets in je kassa');

  // Add the connection, after the password.
  await page.getByLabel(/^Kassaleverancier/).fill(PROVIDER);
  await page.getByRole('button', { name: 'Toevoegen' }).click();
  await confirmPassword(page);
  const row = page.getByTestId('pos-connection').filter({ hasText: PROVIDER });
  await expect(row).toContainText('Nog geen geheim');
  await shot(page, '01-connection-added');

  // Issue the secret: shown once with the address.
  await row.getByRole('button', { name: /Geheim uitgeven/ }).click();
  const card = page.getByTestId('pos-secret');
  await expect(card).toBeVisible();
  secret = await card.getByRole('textbox', { name: 'Geheim' }).inputValue();
  endpoint = await card.getByRole('textbox', { name: 'Adres voor je kassa' }).inputValue();
  expect(secret).toMatch(/^gpos_/);
  expect(endpoint).toMatch(/\/api\/integrations\/pos\/[0-9a-f-]{36}\/events$/);
  await expect(row).toContainText('Actief');
  await shot(page, '02-secret-shown-once');
  await card.getByRole('button', { name: 'Ik heb het bewaard' }).click();
  await expect(card).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(secret);

  // The simulated POS sends four events.
  const first = await send(request, endpoint, secret, walkIn(1, { tableRef: 'A4' }));
  expect(first.status()).toBe(200);
  const firstResult = (await first.json()) as { status: string; reservationId: string | null };
  expect(['seated', 'unassigned']).toContain(firstResult.status);
  // A repeated delivery gets the same answer and creates nothing new.
  const again = await send(request, endpoint, secret, walkIn(1, { tableRef: 'A4' }));
  expect(await again.json()).toEqual(firstResult);
  const unknown = await send(request, endpoint, secret, walkIn(2, { tableRef: 'Terras 99', partySize: 3 }));
  expect(await unknown.json()).toMatchObject({ status: 'unassigned', reason: 'table_unknown' });
  const old = await send(request, endpoint, secret, walkIn(3, {}, 180));
  expect(await old.json()).toMatchObject({ status: 'rejected', reason: 'too_old', reservationId: null });
  const forged = await send(request, endpoint, 'gpos_wrong-secret', walkIn(4));
  expect(forged.status()).toBe(401);
  const created = await sql<{ n: number }>(
    env.ownerUrl,
    `SELECT count(*)::int AS n FROM reservation WHERE location_id = $1 AND request_id LIKE $2`,
    [AMERSFOORT, `pos:%:E2E-${run}-%`],
  );
  expect(created[0]!.n).toBe(2);

  // The event log explains each result.
  await page.reload();
  const log = page.getByRole('table', { name: 'Meldingen' });
  await expect(log.getByTestId('pos-event')).toHaveCount(3);
  await expect(log.getByTestId('pos-event').filter({ hasText: 'Terras 99' })).toContainText(
    'De kassa noemde een tafel die Guestit niet kent.',
  );
  await expect(log).toContainText('De melding was meer dan 2 uur oud.');
  await expect(row).toContainText('laatste melding');
  await log.getByTestId('pos-event').last().scrollIntoViewIfNeeded();
  await shot(page, '03-event-log');

  // The walk-ins are in the day list with their origin.
  await page.goto(`/l/${AMERSFOORT}/reservations?view=list`);
  const list = page.getByRole('table', { name: 'Reserveringen' });
  await expect(list.getByText('Walk-in · kassa').first()).toBeVisible();
  await shot(page, '04-day-list-walk-in-pos');
  await page.context().close();
});

test('phone width and English: the POS screen fits 390 px', async ({ browser }) => {
  test.skip(!secret, 'needs the connection of the first test');
  const page = await open(browser, { width: 390, height: 844 }, 'en-GB');
  await page.goto(`/l/${AMERSFOORT}/settings/pos`);
  const english = page.getByRole('button', { name: 'English' }).first();
  if ((await english.getAttribute('aria-pressed')) !== 'true') await english.click();
  await expect(page.getByRole('heading', { name: 'POS walk-ins', level: 1 })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Event log' })).toBeVisible();
  await expect(page.getByTestId('pos-connection').filter({ hasText: PROVIDER })).toContainText('Active');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await shot(page, '05-phone-english');
  // Back to Dutch for the other suites that sign in as this person.
  await page.getByRole('button', { name: 'Nederlands' }).first().click();
  await page.context().close();
});
