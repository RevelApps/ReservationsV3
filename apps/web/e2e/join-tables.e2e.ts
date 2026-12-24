import { expect, type Locator, type Page, test } from '@playwright/test';
import { signIn } from './support/actions';
import { readEnvironment } from './support/environment';

// DR-207 (owner of De Koncurrent, 2026-12-24) against the real api: a table that is too small is no refusal;
// staff add a table with "+", and the tables together stay as a combination. K1 and K2 seat 4 each.

const env = readEnvironment();
const UTRECHT = env.locations.utrecht;
const dateAt = (n: number) =>
  new Date(Date.parse(`${env.dates.flow}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Reads the floor and, with a name, books a party of 7 at `table` (on purpose) or without a table. */
async function api(page: Page, date: string, name?: string, table?: string, bookingStatus = 'confirmed') {
  return page.evaluate(
    async ({ location, date, name, table, bookingStatus }) => {
      const csrf = decodeURIComponent(document.cookie.match(/__Host-guestit_csrf=([^;]+)/)?.[1] ?? '');
      const me = (await (await fetch('/api/me')).json()) as { memberships: { organisationId: string | null }[] };
      const org = me.memberships.find((m) => m.organisationId)!.organisationId!;
      const base = `/api/orgs/${org}/locations/${location}`;
      const floor = (await (await fetch(`${base}/floor?date=${date}`)).json()) as {
        tables: { id: string; label: string; zoneId: string }[];
        combinations: { name: string; tableIds: string[] }[];
      };
      const id = (label: string) => floor.tables.find((x) => x.label === label)!.id;
      const pairs = floor.combinations.filter(
        (c) => c.tableIds.length === 2 && c.tableIds.includes(id('K1')) && c.tableIds.includes(id('K2')),
      ).length;
      if (!name) return { pairs, status: 0 };
      const res = await fetch(`${base}/reservations`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({
          date,
          time: '18:00',
          partySize: 7,
          bookingStatus,
          channel: 'counter',
          source: 'phone',
          guest: { name },
          seat: table
            ? { type: 'table', id: id(table) }
            : { type: 'zone', id: floor.tables.find((x) => x.label === 'K1')!.zoneId },
          ...(table ? { override: { codes: ['too-small'], reason: 'E2E bewust' } } : {}),
        }),
      });
      return { pairs, status: res.status };
    },
    { location: UTRECHT, date, name, table, bookingStatus },
  );
}
const signedIn = async (page: Page, person: { email: string; password: string }) => {
  await signIn(page, person as never);
  await expect(page).toHaveURL(/\/(l\/[^/]+\/reservations|select-location)/);
};
const shot = (page: Page, name: string) =>
  process.env.MOVE_SHOTS ? page.screenshot({ path: `${process.env.MOVE_SHOTS}/${name}.png` }) : null;
const question = (page: Page) => page.getByRole('dialog', { name: 'Tafel K1 is voor 4, de groep is 7.' });
/** Picks an option of a list once it is there. */
async function add(list: Locator, text: string) {
  const option = list.locator('option', { hasText: text });
  await expect(option).toHaveCount(1);
  await list.selectOption((await option.getAttribute('value'))!);
}

test.describe.configure({ mode: 'serial' });

test('the planner: a table that is too small asks for a table with "+", and the pair stays', async ({ page }) => {
  const date = dateAt(33);
  await signedIn(page, env.people.manager);
  expect((await api(page, date, 'E2E Groep', 'S1')).status).toBe(201);
  await page.goto(`/l/${UTRECHT}/reservations?date=${date}&view=matrix`);
  const lane = (label: string) => page.getByLabel(new RegExp(`^Tafel ${label},`));
  const block = page.getByRole('button', { name: /^E2E Groep, 18:00/ }).first();
  await expect(lane('S1')).toContainText('E2E Groep');
  const drag = async (to: Locator) => {
    const a = (await block.boundingBox())!;
    const b = (await to.boundingBox())!;
    await page.mouse.move(a.x + 30, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + 60, a.y + 8, { steps: 3 });
    await page.mouse.move(a.x + 60, b.y + b.height / 2, { steps: 6 });
    await page.mouse.up();
  };
  await drag(lane('K1'));
  await expect(question(page)).toBeVisible();
  await expect(question(page)).toContainText('4 van 7 plaatsen');
  await page.keyboard.press('Escape');
  await expect(question(page)).toHaveCount(0);
  await expect(lane('S1')).toContainText('E2E Groep');

  await drag(lane('K1'));
  await shot(page, 'desktop-vraag');
  await add(question(page).getByLabel('Tafel toevoegen'), 'K2');
  await expect(question(page)).toContainText('K1 + K2');
  await expect(question(page)).toContainText('8 van 7 plaatsen');
  // The question is drawn outside the shell and still wears its blue.
  const colour = (l: Locator) => l.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await colour(question(page).getByRole('button', { name: 'Toewijzen' }))).toBe('rgb(41, 95, 227)');
  await shot(page, 'desktop-tafel-erbij');
  await question(page).getByRole('button', { name: 'Toewijzen' }).click();
  await expect(page.locator('.toast', { hasText: 'E2E Groep staat nu op tafel K1 + K2.' })).toBeVisible();
  // Both tables are taken, without a reload.
  await expect(lane('K1')).toContainText('E2E Groep');
  await expect(lane('K2')).toContainText('E2E Groep');
  await shot(page, 'desktop-klaar');
  await page.getByRole('button', { name: 'Ongedaan maken' }).click();
  await expect(lane('S1')).toContainText('E2E Groep');
  expect((await api(page, date)).pairs).toBe(1);
});

test('a phone: "Verplaats", the table, "+", and the same pair is used again', async ({ browser }) => {
  const date = dateAt(34);
  const context = await browser.newContext({
    locale: 'nl-NL',
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  await signedIn(page, env.people.manager);
  expect((await api(page, date, 'E2E Groep')).status).toBe(201);
  await page.goto(`/l/${UTRECHT}/reservations?date=${date}`);
  await page.locator('.pb-res', { hasText: 'E2E Groep' }).tap();
  await page.getByRole('button', { name: 'Verplaats' }).tap();
  const table = (label: string) => page.locator(`.pt-tile[data-label="${label}"]`);
  await table('K1').tap();
  await expect(question(page)).toBeVisible();
  await add(question(page).getByLabel('Tafel toevoegen'), 'K2');
  await shot(page, 'telefoon-tafel-erbij');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await question(page).getByRole('button', { name: 'Toewijzen' }).tap();
  await expect(table('K1')).toContainText('E2E Groep');
  await expect(table('K2')).toContainText('E2E Groep');
  expect((await api(page, date)).pairs).toBe(1);

  // "+" beside the table in the booking itself; alone at the small table is allowed too.
  const other = dateAt(35);
  expect((await api(page, other, 'E2E Alleen', 'K1')).status).toBe(201);
  await page.goto(`/l/${UTRECHT}/reservations?date=${other}`);
  await page.locator('.pb-res', { hasText: 'E2E Alleen' }).tap();
  await page.getByRole('button', { name: 'Wijzigen' }).tap();
  await page.waitForTimeout(500);
  await shot(page, 'telefoon-wijzigen');
  await add(page.getByLabel('Tafel toevoegen'), 'K2');
  await expect(page.getByLabel('Tafel', { exact: true })).toContainText('K1 + K2');
  await context.close();
});

test('a new reservation: saving a party that does not fit the chosen table asks first', async ({ page }) => {
  const date = dateAt(36);
  await signedIn(page, env.people.manager);
  await page.goto(`/l/${UTRECHT}/reservations?date=${date}&view=list&r=new`);
  const form = page.getByRole('dialog', { name: 'Nieuwe reservering' });
  await form.getByLabel('Naam', { exact: true }).fill('E2E Nieuw');
  for (let i = 0; i < 5; i++) await form.getByRole('button', { name: 'Eén persoon meer' }).click();
  await form.locator('.qp-line', { hasText: 'Tafel' }).first().click();
  await add(form.getByLabel('Kleinere tafel'), 'K1');
  await expect(question(page)).toBeVisible();
  await add(question(page).getByLabel('Tafel toevoegen'), 'K2');
  await question(page).getByRole('button', { name: 'Toewijzen' }).click();
  await shot(page, 'nieuwe-reservering');
  await form.getByRole('button', { name: 'Opslaan', exact: true }).click();
  await expect(page.getByText('Reservering opgeslagen.')).toBeVisible();
  await expect(page.locator('tr, .rrow, li', { hasText: 'E2E Nieuw' }).first()).toContainText('K1 + K2');
  expect((await api(page, date)).pairs).toBe(1);
});

test('a new reservation for 14: more guests than the zone has chairs, and staff still decide', async ({ page }) => {
  const date = dateAt(40);
  await signedIn(page, env.people.manager);
  await page.goto(`/l/${UTRECHT}/reservations?date=${date}&view=list&r=new`);
  const form = page.getByRole('dialog', { name: 'Nieuwe reservering' });
  await form.getByLabel('Naam', { exact: true }).fill('E2E Veertien');
  for (let i = 0; i < 12; i++) await form.getByRole('button', { name: 'Eén persoon meer' }).click();
  await form.locator('.qp-line', { hasText: 'Tafel' }).first().click();
  await add(form.getByLabel('Kleinere tafel'), 'K1');
  const ask = page.getByRole('dialog', { name: 'Tafel K1 is voor 4, de groep is 14.' });
  await add(ask.getByLabel('Tafel toevoegen'), 'K2');
  await expect(ask).toContainText('8 van 14 plaatsen');
  await ask.getByRole('button', { name: 'Toewijzen' }).click();
  await form.getByRole('button', { name: 'Opslaan', exact: true }).click();
  await expect(page.getByText('Reservering opgeslagen.')).toBeVisible();
  await expect(page.locator('tr, .rrow, li', { hasText: 'E2E Veertien' }).first()).toContainText('K1 + K2');
});

test('a request of a large group is accepted at two tables from the waiting button', async ({ page }) => {
  const date = dateAt(38);
  await signedIn(page, env.people.manager);
  expect((await api(page, date, 'E2E Aanvraag', undefined, 'request')).status).toBe(201);
  await page.goto(`/l/${UTRECHT}/reservations?date=${date}&view=matrix`);
  await page.getByTestId('day-waiting').click();
  const panel = page.getByRole('dialog', { name: 'Wacht op antwoord' });
  await add(panel.getByLabel('Tafel kiezen voor E2E Aanvraag'), 'K1 ·');
  await expect(question(page)).toBeVisible();
  await add(question(page).getByLabel('Tafel toevoegen'), 'K2');
  await question(page).getByRole('button', { name: 'Toewijzen' }).click();
  await expect(question(page)).toHaveCount(0);
  await panel.getByRole('button', { name: 'Accepteren' }).click();
  await expect(page.getByText('E2E Aanvraag is geaccepteerd.')).toBeVisible();
  const lane = (label: string) => page.getByLabel(new RegExp(`^Tafel ${label},`));
  await expect(lane('K1')).toContainText('E2E Aanvraag');
  await expect(lane('K2')).toContainText('E2E Aanvraag');
});

test('who may not overbook gets no question', async ({ page }) => {
  const date = dateAt(37);
  await signedIn(page, env.people.host);
  expect((await api(page, date, 'E2E Host')).status).toBe(201);
  expect((await api(page, date, 'E2E Geweigerd', 'K1')).status).toBe(403);
  await page.goto(`/l/${UTRECHT}/reservations?date=${date}&view=list`);
  await page.getByText('E2E Host').first().click();
  await expect(page.getByRole('button', { name: 'Verplaats' })).toBeVisible();
  await page.getByRole('button', { name: 'Wijzigen' }).click();
  await expect(page.getByLabel('Tafel toevoegen')).toHaveCount(0);
});
