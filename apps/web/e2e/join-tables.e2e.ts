import { expect, type Locator, type Page, test } from '@playwright/test';
import { signIn } from './support/actions';
import { readEnvironment } from './support/environment';

// DR-207 and DR-210 (owner of De Koncurrent, 2026-12-24 and 25) against the real api: a large party gets its tables by
// tapping them. A table that is too small is no refusal, staff without `reservation.overbook` do it too, and the
// tables together stay as a combination. K1 and K2 seat 4 each, S1 and S2 seat 2.

const env = readEnvironment();
const UTRECHT = env.locations.utrecht;
const dateAt = (n: number) =>
  new Date(Date.parse(`${env.dates.flow}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

interface Booking {
  name: string;
  party?: number;
  /** A table on purpose; without one the booking waits in the zone. */
  table?: string;
  bookingStatus?: string;
  codes?: string[];
}
/** Reads how often K1 + K2 exists and, with a booking, makes it at 18:00. */
async function api(page: Page, date: string, booking?: Booking) {
  return page.evaluate(
    async ({ location, date, booking }) => {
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
      if (!booking) return { pairs, status: 0, id: '' };
      const res = await fetch(`${base}/reservations`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({
          date,
          time: '18:00',
          // Kamer has two tables of four: seven fit the zone, and no single table.
          partySize: booking.party ?? 7,
          bookingStatus: booking.bookingStatus ?? 'confirmed',
          channel: 'counter',
          source: 'phone',
          guest: { name: booking.name },
          seat: booking.table
            ? { type: 'table', id: id(booking.table) }
            : { type: 'zone', id: floor.tables.find((x) => x.label === 'K1')!.zoneId },
          override: { codes: booking.codes ?? ['too-small'], reason: 'E2E bewust' },
        }),
      });
      const made = (await res.json()) as { reservation?: { id: string } };
      return { pairs, status: res.status, id: made.reservation?.id ?? '' };
    },
    { location: UTRECHT, date, booking },
  );
}
const signedIn = async (page: Page, person: { email: string; password: string }) => {
  await signIn(page, person as never);
  await expect(page).toHaveURL(/\/(l\/[^/]+\/reservations|select-location)/);
};
const shot = (page: Page, name: string) =>
  process.env.MOVE_SHOTS ? page.screenshot({ path: `${process.env.MOVE_SHOTS}/${name}.png` }) : null;
const list = (page: Page) => page.getByRole('dialog', { name: 'Tafel kiezen' });
const tile = (page: Page, table: string) => list(page).getByRole('button', { name: new RegExp(`^Tafel ${table}: `) });
const assign = (page: Page) => list(page).getByRole('button', { name: 'Toewijzen' });
const lane = (page: Page, table: string) => page.getByLabel(new RegExp(`^Tafel ${table},`));
/** Nothing in the list moves while tables are tapped: the owner's rule "the screen never jumps". */
const places = (page: Page) =>
  list(page).evaluate((el) =>
    [el, ...el.querySelectorAll('.tp-tile, .tp-foot, .tp-foot button')].map((x) => {
      const b = x.getBoundingClientRect();
      return [b.x, b.y, b.width, b.height].map(Math.round).join(' ');
    }),
  );

test.describe.configure({ mode: 'serial' });

// First: once K1 + K2 is kept as a pair, seven guests get it by themselves.
test('a request of a large group is accepted at two tables from the waiting button', async ({ page }) => {
  const date = dateAt(38);
  await signedIn(page, env.people.host);
  expect((await api(page, date, { name: 'E2E Aanvraag', bookingStatus: 'request' })).status).toBe(201);
  await page.goto(`/l/${UTRECHT}/reservations?date=${date}&view=matrix`);
  await page.getByTestId('day-waiting').click();
  const panel = page.getByRole('dialog', { name: 'Wacht op antwoord' });
  await panel.getByRole('button', { name: 'Accepteren' }).click();
  await expect(tile(page, 'K1')).toBeEnabled();
  await tile(page, 'K1').click();
  await tile(page, 'K2').click();
  await shot(page, 'aanvraag');
  await assign(page).click();
  await expect(page.getByText('E2E Aanvraag is geaccepteerd.')).toBeVisible();
  await expect(lane(page, 'K1')).toContainText('E2E Aanvraag');
  await expect(lane(page, 'K2')).toContainText('E2E Aanvraag');
});

test('the planner: dropped on a table that is too small, the list opens with it on; the pair stays', async ({
  page,
}) => {
  const date = dateAt(33);
  await signedIn(page, env.people.manager);
  expect((await api(page, date, { name: 'E2E Groep', party: 7, table: 'S1' })).status).toBe(201);
  await page.goto(`/l/${UTRECHT}/reservations?date=${date}&view=matrix`);
  const block = page.getByRole('button', { name: /^E2E Groep, 18:00/ }).first();
  await expect(lane(page, 'S1')).toContainText('E2E Groep');
  const drag = async (to: Locator) => {
    const a = (await block.boundingBox())!;
    const b = (await to.boundingBox())!;
    await page.mouse.move(a.x + 30, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + 60, a.y + 8, { steps: 3 });
    await page.mouse.move(a.x + 60, b.y + b.height / 2, { steps: 6 });
    await page.mouse.up();
  };
  await drag(lane(page, 'K1'));
  await expect(tile(page, 'K1')).toHaveAttribute('aria-pressed', 'true');
  await expect(list(page)).toContainText('4 plaatsen voor 7 gasten');
  await page.keyboard.press('Escape');
  await expect(list(page)).toHaveCount(0);
  await expect(lane(page, 'S1')).toContainText('E2E Groep');

  await drag(lane(page, 'K1'));
  await expect(tile(page, 'S1')).toBeEnabled();
  await shot(page, 'desktop-lijst');
  const before = await places(page);
  await tile(page, 'K2').click();
  await expect(list(page)).toContainText('K1 + K2');
  await expect(list(page)).toContainText('8 plaatsen voor 7 gasten');
  expect(await places(page)).toEqual(before);
  // The list is drawn outside the shell and still wears its blue.
  expect(await assign(page).evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(41, 95, 227)');
  await shot(page, 'desktop-twee-tafels');
  await assign(page).click();
  await expect(page.locator('.toast', { hasText: 'E2E Groep staat nu op tafel K1 + K2.' })).toBeVisible();
  // Both tables are taken, without a reload.
  await expect(lane(page, 'K1')).toContainText('E2E Groep');
  await expect(lane(page, 'K2')).toContainText('E2E Groep');
  await shot(page, 'desktop-klaar');
  await page.getByRole('button', { name: 'Ongedaan maken' }).click();
  await expect(lane(page, 'S1')).toContainText('E2E Groep');
  expect((await api(page, date)).pairs).toBe(1);
});

test('a phone, staff without the right to break rules: "Choose table", two taps, "Assign"', async ({ browser }) => {
  const date = dateAt(34);
  const context = await browser.newContext({
    locale: 'nl-NL',
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  await signedIn(page, env.people.host);
  expect((await api(page, date, { name: 'E2E Groep' })).status).toBe(201);
  await page.goto(`/l/${UTRECHT}/reservations?date=${date}`);
  await page.locator('.pb-res', { hasText: 'E2E Groep' }).tap();
  await shot(page, 'telefoon-kaart');
  await page.getByRole('button', { name: 'Tafel kiezen' }).tap();
  await expect(tile(page, 'K1')).toBeEnabled();
  await shot(page, 'telefoon-lijst');
  const before = await places(page);
  await tile(page, 'K1').tap();
  await tile(page, 'K2').tap();
  await expect(list(page)).toContainText('8 plaatsen voor 7 gasten');
  expect(await places(page)).toEqual(before);
  await shot(page, 'telefoon-twee-tafels');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await assign(page).tap();
  await expect(page.locator('.toast', { hasText: 'E2E Groep staat nu op tafel K1 + K2.' })).toBeVisible();
  await expect(list(page)).toHaveCount(0);
  await shot(page, 'telefoon-klaar');
  // The pair of the first test is used again, not made twice.
  expect((await api(page, date)).pairs).toBe(1);

  // "+" beside the table in the booking itself; one table that is too small was allowed too.
  const other = dateAt(35);
  expect((await api(page, other, { name: 'E2E Alleen', party: 9, table: 'K1' })).status).toBe(201);
  await page.goto(`/l/${UTRECHT}/reservations?date=${other}`);
  await page.locator('.pb-res', { hasText: 'E2E Alleen' }).tap();
  await page.getByRole('button', { name: 'Wijzigen' }).tap();
  await page.waitForTimeout(500);
  await shot(page, 'telefoon-wijzigen');
  await page.getByRole('button', { name: 'Tafel kiezen' }).tap();
  await expect(tile(page, 'K1')).toHaveAttribute('aria-pressed', 'true');
  await tile(page, 'K2').tap();
  // Still one seat short: staff decide, also without the right to break rules.
  await expect(list(page)).toContainText('8 plaatsen voor 9 gasten');
  await assign(page).tap();
  await expect(page.getByLabel('Tafel', { exact: true })).toContainText('K1 + K2');

  // A booking that outgrows its table: which tables go with it is asked by itself.
  const grows = dateAt(41);
  expect((await api(page, grows, { name: 'E2E Groeit', party: 4, table: 'K1' })).status).toBe(201);
  await page.goto(`/l/${UTRECHT}/reservations?date=${grows}`);
  await page.locator('.pb-res', { hasText: 'E2E Groeit' }).tap();
  await page.getByRole('button', { name: 'Wijzigen' }).tap();
  await page.getByRole('textbox', { name: 'Personen' }).fill('8');
  await page.getByRole('textbox', { name: 'Personen' }).blur();
  await expect(tile(page, 'K1')).toHaveAttribute('aria-pressed', 'true');
  await tile(page, 'K2').tap();
  await expect(list(page)).toContainText('8 plaatsen voor 8 gasten');
  await assign(page).tap();
  await expect(page.getByLabel('Tafel', { exact: true })).toContainText('K1 + K2');
  await expect(page.locator('.pb-res', { hasText: 'E2E Groeit' })).toContainText('8');
  await context.close();
});

test('a new reservation: "Save" opens the list when no table is large enough', async ({ page }) => {
  const date = dateAt(36);
  await signedIn(page, env.people.host);
  await page.goto(`/l/${UTRECHT}/reservations?date=${date}&view=list&r=new`);
  const form = page.getByRole('dialog', { name: 'Nieuwe reservering' });
  await form.getByLabel('Naam', { exact: true }).fill('E2E Nieuw');
  // A large party is typed at once, not tapped guest by guest.
  await form.getByRole('textbox', { name: 'Personen' }).fill('14');
  await expect(form).toContainText('Nog geen tafel');
  await form.getByRole('button', { name: 'Opslaan', exact: true }).click();
  await expect(tile(page, 'K1')).toBeEnabled();
  await tile(page, 'K1').click();
  await tile(page, 'K2').click();
  await expect(list(page)).toContainText('8 plaatsen voor 14 gasten');
  await shot(page, 'nieuwe-reservering');
  await assign(page).click();
  await expect(page.getByText('Reservering opgeslagen.')).toBeVisible();
  await expect(page.locator('tr, .rrow, li', { hasText: 'E2E Nieuw' }).first()).toContainText('K1 + K2');
  expect((await api(page, date)).pairs).toBe(1);
});

test('the next party that fits the pair gets it by itself; one guest more still saves', async ({ page }) => {
  const date = dateAt(40);
  await signedIn(page, env.people.host);
  await page.goto(`/l/${UTRECHT}/reservations?date=${date}&view=list&r=new`);
  const form = page.getByRole('dialog', { name: 'Nieuwe reservering' });
  await form.getByLabel('Naam', { exact: true }).fill('E2E Zeven');
  for (let i = 0; i < 5; i++) await form.getByRole('button', { name: 'Eén persoon meer' }).click();
  await expect(form).toContainText('Tafel K1 + K2 (automatisch)');
  // The review of 24 December (95-1): tables chosen first, then more guests.
  await form.locator('.qp-line', { hasText: 'Tafel' }).first().click();
  await form.getByRole('button', { name: 'Andere tafels…' }).click();
  await tile(page, 'S1').click();
  await tile(page, 'S2').click();
  await assign(page).click();
  await expect(form).toContainText('Tafel S1');
  await form.getByRole('button', { name: 'Eén persoon meer' }).click();
  await form.getByRole('button', { name: 'Opslaan', exact: true }).click();
  await expect(tile(page, 'S1')).toHaveAttribute('aria-pressed', 'true');
  await expect(list(page)).toContainText('4 plaatsen voor 8 gasten');
  await assign(page).click();
  await expect(page.getByText('Reservering opgeslagen.')).toBeVisible();
  await expect(page.locator('tr, .rrow, li', { hasText: 'E2E Zeven' }).first()).toContainText(/S1 ?\+ ?S2/);
});

test('a taken table cannot be tapped, and other rules still need their own right', async ({ page }) => {
  const date = dateAt(37);
  await signedIn(page, env.people.host);
  expect((await api(page, date, { name: 'E2E Eerst', party: 4, table: 'K1' })).status).toBe(201);
  expect((await api(page, date, { name: 'E2E Dubbel', party: 4, table: 'K1' })).status).toBe(409);
  const codes = ['too-small', 'outside-service'];
  expect((await api(page, date, { name: 'E2E Geweigerd', table: 'K2', codes })).status).toBe(403);
  expect((await api(page, date, { name: 'E2E Wacht', party: 4 })).status).toBe(201);
  await page.goto(`/l/${UTRECHT}/reservations?date=${date}&view=list`);
  await page.getByText('E2E Wacht').first().click();
  await page.getByRole('button', { name: 'Tafel kiezen' }).click();
  await expect(tile(page, 'K1')).toBeDisabled();
  await expect(tile(page, 'K1')).toHaveAccessibleName('Tafel K1: bezet');
  await expect(tile(page, 'K2')).toBeEnabled();
  await shot(page, 'bezet');
});

test('who may not choose tables gets no list, and the server refuses it', async ({ page, browser }) => {
  const date = dateAt(39);
  const host = await browser.newPage();
  await signedIn(host, env.people.host);
  const made = await api(host, date, { name: 'E2E Vloer' });
  expect(made.status).toBe(201);
  await host.close();
  await signedIn(page, env.people.floorStaff);
  await page.goto(`/l/${UTRECHT}/reservations?date=${date}&view=list`);
  await page.getByText('E2E Vloer').first().click();
  await expect(page.getByRole('heading', { name: 'E2E Vloer' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Tafel kiezen' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Verplaats' })).toHaveCount(0);
  const status = await page.evaluate(
    async ({ location, date, id }) => {
      const csrf = decodeURIComponent(document.cookie.match(/__Host-guestit_csrf=([^;]+)/)?.[1] ?? '');
      const me = (await (await fetch('/api/me')).json()) as { memberships: { organisationId: string | null }[] };
      const org = me.memberships.find((m) => m.organisationId)!.organisationId!;
      const base = `/api/orgs/${org}/locations/${location}`;
      const floor = (await (await fetch(`${base}/floor?date=${date}`)).json()) as {
        tables: { id: string; label: string }[];
      };
      const res = await fetch(`${base}/reservations/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({
          version: 1,
          patch: {
            seat: { type: 'table', id: floor.tables.find((x) => x.label === 'K1')!.id },
            override: { codes: ['too-small'], reason: 'E2E bewust' },
          },
        }),
      });
      return res.status;
    },
    { location: UTRECHT, date, id: made.id },
  );
  expect(status).toBe(403);
});
