import { type Browser, expect, type Locator, type Page, test } from '@playwright/test';
import { signIn } from './support/actions';
import { readEnvironment, sql } from './support/environment';

// The drawn floor plan (FEAT-041; register DR-208) against the real api: the drawing comes from a file of
// the till, a manager checks and saves it, and the host moves the guest of the second sitting on it.

const env = readEnvironment();
const UTRECHT = env.locations.utrecht;
const dateAt = (n: number) =>
  new Date(Date.parse(`${env.dates.flow}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const shot = (page: Page, name: string) =>
  process.env.PLAN_SHOTS ? page.screenshot({ path: `${process.env.PLAN_SHOTS}/${name}.png` }) : null;

/** What the till answers; two rooms, one table Book does not have, and S2 is not drawn. */
const table = (TableName: string, PositionLeft: number, PositionTop: number, Shape = 1) => ({
  Shape,
  InteriorShapeType: 0,
  TableName,
  PositionLeft,
  PositionTop,
  Width: 100,
  Height: 100,
});
const LAYOUT = [
  {
    FloorName: 'Kamer',
    DisplayOrder: 0,
    BackgroundType: 2,
    BackgroundData: '#f6f3ec',
    LayoutObjects: [
      table('K1', 260, 260),
      table('K2', 760, 260, 2),
      table('99', 760, 640),
      { Shape: 18, InteriorShapeType: 1, PositionLeft: 100, PositionTop: 760, Width: 320, Height: 120 },
    ],
  },
  { FloorName: 'Serre', DisplayOrder: 1, LayoutObjects: [table('S1', 600, 400)] },
];

const clear = () => sql(env.ownerUrl, 'DELETE FROM floor_plan WHERE location_id = $1', [UTRECHT]);
// The other specs of this run expect a location without a drawing.
test.afterAll(clear);

/** Takes the drawing over through the real API, for the tests that only look at it. */
async function drawn(browser: Browser) {
  await clear();
  const context = await browser.newContext({ locale: 'nl-NL' });
  const page = await context.newPage();
  await signIn(page, env.people.manager);
  await expect(page).toHaveURL(/\/(l\/[^/]+\/reservations|select-location)/);
  const status = await page.evaluate(
    async ({ location, layout }) => {
      const csrf = decodeURIComponent(document.cookie.match(/__Host-guestit_csrf=([^;]+)/)?.[1] ?? '');
      const me = (await (await fetch('/api/me')).json()) as { memberships: { organisationId: string | null }[] };
      const org = me.memberships.find((m) => m.organisationId)!.organisationId!;
      const base = `/api/orgs/${org}/locations/${location}/floor-plan`;
      const send = (method: string, path: string, body: unknown) =>
        fetch(base + path, {
          method,
          headers: { 'content-type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() },
          body: JSON.stringify(body),
        });
      const preview = (await (await send('POST', '/import/preview', { layout })).json()) as { fingerprint: string };
      return (await send('PUT', '', { layout, fingerprint: preview.fingerprint })).status;
    },
    { location: UTRECHT, layout: LAYOUT },
  );
  expect(status).toBe(200);
  await context.close();
}

async function book(page: Page, date: string, time: string, name: string, label: string | null, partySize = 2) {
  const status = await page.evaluate(
    async ({ location, date, time, name, label, partySize }) => {
      const csrf = decodeURIComponent(document.cookie.match(/__Host-guestit_csrf=([^;]+)/)?.[1] ?? '');
      const me = (await (await fetch('/api/me')).json()) as { memberships: { organisationId: string | null }[] };
      const org = me.memberships.find((m) => m.organisationId)!.organisationId!;
      const base = `/api/orgs/${org}/locations/${location}`;
      const floor = (await (await fetch(`${base}/floor?date=${date}`)).json()) as {
        tables: { id: string; label: string; zoneId: string }[];
      };
      const res = await fetch(`${base}/reservations`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({
          date,
          time,
          partySize,
          channel: 'counter',
          source: 'phone',
          guest: { name },
          seat: label
            ? { type: 'table', id: floor.tables.find((x) => x.label === label)!.id }
            : { type: 'zone', id: floor.tables.find((x) => x.label === 'K1')!.zoneId },
          ...(partySize > 4 ? { override: { codes: ['too-small'], reason: 'E2E bewust' } } : {}),
        }),
      });
      return res.status;
    },
    { location: UTRECHT, date, time, name, label, partySize },
  );
  expect(status).toBe(201);
}

const onPlan = (page: Page, label: string) => page.locator(`.fp-table[data-label="${label}"]`);
const middle = async (locator: Locator) => {
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

test('a manager takes the drawing over from a file and sees first what will be linked', async ({ page }) => {
  await clear();
  await signIn(page, env.people.manager);
  await page.goto(`/l/${UTRECHT}/settings/zones?tab=plan`);
  await expect(page.getByText('Er is nog geen plattegrond.')).toBeVisible();
  const file = page.locator('input[type="file"]');
  await file.setInputFiles({ name: 'zaal.json', mimeType: 'application/json', buffer: Buffer.from('geen json') });
  await expect(page.getByRole('alert').filter({ hasText: 'geen tekening uit de kassa' })).toBeVisible();

  const json = Buffer.from(`\uFEFF${JSON.stringify(LAYOUT)}`);
  await file.setInputFiles({ name: 'zaal.json', mimeType: 'application/json', buffer: json });
  const check = page.getByRole('group', { name: 'Controleer eerst' });
  await expect(check).toContainText('2 tafels gekoppeld');
  await expect(check).toContainText('1 tafel gekoppeld');
  await expect(check).toContainText(/Niet in Guestit Book.*99/);
  await expect(check).toContainText(/Niet getekend in de kassa.*S2/);
  await shot(page, 'inladen-controle');
  await check.getByRole('button', { name: 'Plattegrond opslaan' }).click();
  await expect(page.locator('.toast', { hasText: 'Plattegrond opgeslagen' })).toBeVisible();
  await expect(check).toHaveCount(0);
  await expect(page.getByText(/^Overgenomen op/)).toBeVisible();
});

test('the guest of the second sitting is moved: choose a time after the first half, drag, undo', async ({
  page,
  browser,
}) => {
  const date = dateAt(46);
  await drawn(browser);
  await signIn(page, env.people.host);
  await expect(page).toHaveURL(/\/(l\/[^/]+\/reservations|select-location)/);
  await book(page, date, '17:00', 'E2E Eerste', 'K1');
  await book(page, date, '19:00', 'E2E Tweede', 'K1');
  await book(page, date, '19:00', 'E2E Los', null);

  await page.goto(`/l/${UTRECHT}/floor?date=${date}`);
  await expect(onPlan(page, 'K1')).toContainText('E2E Eerste');
  await expect(onPlan(page, 'S1')).toHaveCount(0);
  await page.getByRole('button', { name: /^Tijd kiezen/ }).click();
  await shot(page, 'tijd-kiezen');
  await page.getByRole('button', { name: '18:00', exact: true }).click();
  await expect(onPlan(page, 'K1')).toContainText('E2E Eerste');
  await page.getByRole('button', { name: 'Kwartier later' }).click();
  await expect(onPlan(page, 'K1')).toContainText('E2E Tweede');
  await expect(onPlan(page, 'K1').getByRole('button', { name: /^E2E Eerste zit hier tot/ })).toBeVisible();
  await shot(page, 'tweede-shift');

  const from = await middle(onPlan(page, 'K1').locator('.fp-top'));
  const to = await middle(onPlan(page, 'K2').locator('.fp-top'));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, from.y + 10, { steps: 5 });
  await shot(page, 'slepen');
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator('.toast', { hasText: 'E2E Tweede staat nu op tafel K2.' })).toBeVisible();
  // K2 is still free at 18:15 and names who comes; K1 shows its own guest again. Undo puts it back.
  const coming = onPlan(page, 'K2').getByRole('button', { name: 'Hierna E2E Tweede om 19:00' });
  await expect(coming).toBeVisible();
  await expect(onPlan(page, 'K1')).toContainText('E2E Eerste');
  await page.getByRole('button', { name: 'Ongedaan maken' }).click();
  await expect(onPlan(page, 'K1')).toContainText('E2E Tweede');
  await expect(coming).toHaveCount(0);

  // The bookings of one table, and the ones without a table; the other room; the tiles are still there.
  await onPlan(page, 'K1').locator('.fp-top').click();
  const card = page.getByRole('dialog', { name: 'Tafel K1' });
  await expect(card).toContainText('E2E Eerste');
  await expect(card).toContainText('E2E Tweede');
  await shot(page, 'tafelkaart');
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  await page.getByRole('button', { name: /^Zonder tafel/ }).click();
  await expect(page.getByRole('complementary', { name: 'Zonder tafel' })).toContainText('E2E Los');
  await shot(page, 'zonder-tafel');
  await page.getByRole('group', { name: 'Ruimte' }).getByRole('button', { name: 'Serre' }).click();
  await expect(onPlan(page, 'S1')).toBeVisible();
  await page.getByRole('button', { name: 'Tegels' }).click();
  await expect(page.locator('.ftcell').first()).toBeVisible();
  await page.reload();
  await expect(page.locator('.ftcell').first()).toBeVisible();
  await page.getByRole('button', { name: 'Plattegrond', exact: true }).click();
  await expect(page.locator('.fp-room')).toBeVisible();
});

test('a tablet: hold and drag with a finger, also from the time of who comes next', async ({ browser }) => {
  const date = dateAt(47);
  await drawn(browser);
  const context = await browser.newContext({
    locale: 'nl-NL',
    viewport: { width: 1180, height: 820 },
    hasTouch: true,
  });
  const page = await context.newPage();
  await signIn(page, env.people.host);
  await expect(page).toHaveURL(/\/(l\/[^/]+\/reservations|select-location)/);
  await book(page, date, '17:00', 'E2E Vroeg', 'K1');
  await book(page, date, '19:00', 'E2E Laat', 'K1');
  await page.goto(`/l/${UTRECHT}/floor?date=${date}`);
  await expect(onPlan(page, 'K1')).toContainText('E2E Vroeg');
  await shot(page, 'tablet');

  const cdp = await context.newCDPSession(page);
  const finger = async (from: Locator, to: Locator) => {
    const [a, b] = [await middle(from), await middle(to)];
    const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', x: number, y: number) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    await send('touchStart', a.x, a.y);
    await page.waitForTimeout(500);
    for (let i = 1; i <= 8; i++) await send('touchMove', a.x + ((b.x - a.x) * i) / 8, a.y + ((b.y - a.y) * i) / 8);
    await shot(page, 'tablet-slepen');
    await send('touchEnd', b.x, b.y);
  };
  await finger(onPlan(page, 'K1').locator('.fp-chip'), onPlan(page, 'K2').locator('.fp-top'));
  await expect(page.locator('.toast', { hasText: 'E2E Laat staat nu op tafel K2.' })).toBeVisible();
  await expect(onPlan(page, 'K1')).toContainText('E2E Vroeg');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await context.close();
});

test('a party on a table that is too small: the plan asks for a table with "+" and shows it at both (DR-207)', async ({
  page,
  browser,
}) => {
  const date = dateAt(48);
  await drawn(browser);
  await signIn(page, env.people.manager);
  await expect(page).toHaveURL(/\/(l\/[^/]+\/reservations|select-location)/);
  await book(page, date, '18:00', 'E2E Groep', 'K2', 7);
  await page.goto(`/l/${UTRECHT}/floor?date=${date}`);
  await page.getByRole('button', { name: /^Tijd kiezen/ }).click();
  await page.getByRole('button', { name: '18:00', exact: true }).click();
  await expect(onPlan(page, 'K2')).toContainText('E2E Groep');

  const from = await middle(onPlan(page, 'K2').locator('.fp-top'));
  const to = await middle(onPlan(page, 'K1').locator('.fp-top'));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, from.y + 10, { steps: 5 });
  await expect(onPlan(page, 'K1')).toContainText('max. 4 personen');
  await shot(page, 'te-klein-slepen');
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();

  const question = page.getByRole('dialog', { name: 'Tafel K1 is voor 4, de groep is 7.' });
  await expect(question).toBeVisible();
  const option = question.getByLabel('Tafel toevoegen').locator('option', { hasText: 'K2' });
  await question.getByLabel('Tafel toevoegen').selectOption((await option.getAttribute('value'))!);
  await expect(question).toContainText('8 van 7 plaatsen');
  await shot(page, 'te-klein-vraag');
  await question.getByRole('button', { name: 'Toewijzen' }).click();
  await expect(page.locator('.toast', { hasText: 'E2E Groep staat nu op tafel K1 + K2.' })).toBeVisible();
  await expect(onPlan(page, 'K1')).toContainText('E2E Groep');
  await expect(onPlan(page, 'K2')).toContainText('E2E Groep');
  await shot(page, 'te-klein-klaar');
});
