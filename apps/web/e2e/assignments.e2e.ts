import { expect, type Page, test } from '@playwright/test';
import { chooseLanguage, inLanguage, openMenuGroup, signIn, openAdvanced } from './support/actions';
import { type Person, readEnvironment } from './support/environment';

// Block B18 end to end, against the real api and database: the table
// assignment workflow (translated from the prototype's e2e_toewijzen and its
// floor overview and walk-in), lock and unlock (register DR-71 b), both
// languages and the phone and tablet widths. The floor comes from
// e2e/support/environment.ts (addFloor): Utrecht has Kamer K1, K2 (4) and
// Serre S1, S2 (2) with Diner 17:00–21:45; Amersfoort has A1–A4 and a service
// all day, so a walk-in ("now") can be placed whenever the suite runs.

const env = readEnvironment();
const UTRECHT = env.locations.utrecht;
const AMERSFOORT = env.locations.amersfoort;
// A day of its own: two days after the B17 flows' day (B17 screenshots use the day after).
const DATE = new Date(Date.parse(`${env.dates.flow}T12:00:00Z`) + 2 * 86_400_000).toISOString().slice(0, 10);

const workList = (page: Page) => page.getByRole('table', { name: /^(Nog toe te wijzen|Still to assign)$/ });

async function signedIn(page: Page, person: Person) {
  await signIn(page, person);
  await expect(page).toHaveURL(/\/(l\/[^/]+\/reservations|select-location)/);
}

async function language(page: Page, name: 'English' | 'Nederlands') {
  if (await inLanguage(page, name)) return;
  const saved = page.waitForResponse((r) => r.url().endsWith('/api/auth/locale') && r.status() === 204);
  await chooseLanguage(page, name);
  await saved;
}

/** Books reservations without a table through the real API, as the signed-in user; returns their ids. */
async function bookWithoutTable(
  page: Page,
  location: string,
  date: string,
  bookings: { time: string; name: string; partySize: number; zone: string }[],
): Promise<string[]> {
  return page.evaluate(
    async ({ location, date, bookings }) => {
      const csrf = decodeURIComponent(document.cookie.match(/__Host-guestit_csrf=([^;]+)/)?.[1] ?? '');
      const me = (await (await fetch('/api/me')).json()) as { memberships: { organisationId: string | null }[] };
      const org = me.memberships.find((m) => m.organisationId)!.organisationId!;
      const base = `/api/orgs/${org}/locations/${location}`;
      const floor = (await (await fetch(`${base}/floor?date=${date}`)).json()) as {
        zones: { id: string; name: string }[];
      };
      const ids: string[] = [];
      for (const b of bookings) {
        const res = await fetch(`${base}/reservations`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() },
          body: JSON.stringify({
            date,
            time: b.time,
            partySize: b.partySize,
            channel: 'counter',
            source: 'phone',
            seat: { type: 'zone', id: floor.zones.find((z) => z.name === b.zone)!.id },
            guest: { name: b.name },
          }),
        });
        if (res.status !== 201) throw new Error(`booking ${b.name}: ${res.status}`);
        ids.push(((await res.json()) as { reservation: { id: string } }).reservation.id);
      }
      return ids;
    },
    { location, date, bookings },
  );
}

test.describe('the "to be assigned" work list (Dutch)', () => {
  test('from the service to the work list: sort, filter, one click with undo, choose a seat yourself', async ({
    page,
  }) => {
    await signedIn(page, env.people.manager);
    await bookWithoutTable(page, UTRECHT, DATE, [
      { time: '19:00', name: 'Toewijs Anna', partySize: 2, zone: 'Serre' },
      { time: '18:00', name: 'Toewijs Bas', partySize: 4, zone: 'Kamer' },
      { time: '20:00', name: 'Toewijs Cor', partySize: 3, zone: 'Kamer' },
    ]);

    // The service view links to the bookings of that service still without a table.
    await page.goto(`/l/${UTRECHT}/reservations?date=${DATE}&mode=service&svc=0`);
    await page.getByRole('link', { name: 'Toewijzen · 3' }).click();
    await expect(page).toHaveURL(new RegExp(`/assign\\?date=${DATE}&service=`));
    const names = () => workList(page).getByRole('row').locator('td:nth-child(2) button');
    await expect(names()).toHaveText(['Toewijs Bas', 'Toewijs Anna', 'Toewijs Cor']);

    // Sorting and the zone filter.
    await page.getByRole('button', { name: 'Groepsgrootte' }).click();
    await expect(names()).toHaveText(['Toewijs Bas', 'Toewijs Cor', 'Toewijs Anna']);
    await page.getByRole('group', { name: 'Zone' }).getByRole('button', { name: 'Serre' }).click();
    await expect(names()).toHaveText(['Toewijs Anna']);
    await page.getByRole('button', { name: 'Alle zones' }).click();

    // One click: the best free seat in its own zone; undo puts it back in its zone.
    await page.getByRole('button', { name: 'Toewijs Anna op de best passende vrije tafel zetten' }).click();
    await expect(page.getByText(/Toewijs Anna zit op S[12]\./)).toBeVisible();
    await expect(names()).toHaveCount(2);
    await page.getByRole('button', { name: 'Ongedaan maken' }).click();
    await expect(page.getByText('Toewijzing teruggedraaid.')).toBeVisible();
    await expect(names()).toHaveCount(3);

    // Choose yourself: the panel lists only valid seats, the best marked; a party of 4 never fits a 2-seat table.
    await workList(page).getByRole('row').filter({ hasText: 'Toewijs Bas' }).click();
    const seats = page.getByRole('group', { name: '1. Tafel of combinatie kiezen' });
    await expect(seats.getByRole('button').first()).toContainText('Beste match');
    await expect(seats.getByRole('button', { name: /^S[12] / })).toHaveCount(0);
    await seats.getByRole('button', { name: /^K2 / }).click();
    await expect(page.getByText('Toewijs Bas zit op K2.')).toBeVisible();
    await expect(names()).toHaveText(['Toewijs Cor', 'Toewijs Anna']); // still sorted by party size;

    // The table is final (chosen by staff) and visible in the day list.
    await page.goto(`/l/${UTRECHT}/reservations?date=${DATE}&view=list`);
    const bas = page.getByRole('table', { name: 'Reserveringen' }).getByRole('row').filter({ hasText: 'Toewijs Bas' });
    await expect(bas).toContainText('K2');
    await expect(bas).not.toContainText('Voorlopig');
  });

  test('lock a table: it cannot be moved until it is unlocked, and the history says so', async ({ page }) => {
    await signedIn(page, env.people.manager);
    const [id] = await bookWithoutTable(page, UTRECHT, DATE, [
      { time: '17:15', name: 'Slot Daan', partySize: 2, zone: 'Kamer' },
    ]);
    await page.goto(`/l/${UTRECHT}/reservations?date=${DATE}&r=${id}`);
    await openAdvanced(page);
    const editor = page.locator('.edcard');
    // FEAT-024 P5: the editor offers the engine's valid seats as chips, the best one marked; a click saves.
    const seat = editor.getByRole('group', { name: 'Tafel', exact: true }).getByRole('button', { name: /Beste match/ });
    await expect(seat).toHaveCount(1);
    await seat.click();
    await expect(seat).toHaveAttribute('aria-pressed', 'true');
    await expect(editor.getByText('Alle wijzigingen opgeslagen')).toBeVisible();

    await editor.getByRole('button', { name: 'Meer acties' }).click();
    await page.getByRole('menuitem', { name: 'Tafel vastzetten' }).click();
    await expect(page.getByText('Tafel vastgezet.')).toBeVisible();
    await expect(
      editor.getByRole('group', { name: 'Tafel', exact: true }).locator('button[aria-pressed="true"]'),
    ).toBeDisabled();
    await expect(editor.getByText('Vastgezet', { exact: true })).toBeVisible();
    // The list behind the slide-over (the day opens as the matrix; DR-116).
    await page.goto(`/l/${UTRECHT}/reservations?date=${DATE}&view=list&r=${id}`);
    const row = page.getByRole('table', { name: 'Reserveringen' }).getByRole('row').filter({ hasText: 'Slot Daan' });
    await expect(row.getByText('Vastgezet')).toHaveCount(1);

    // The server refuses a move while locked (409 ASSIGNMENT_LOCKED), even past the screen.
    const status = await page.evaluate(async (reservationId) => {
      const csrf = decodeURIComponent(document.cookie.match(/__Host-guestit_csrf=([^;]+)/)?.[1] ?? '');
      const me = (await (await fetch('/api/me')).json()) as {
        memberships: { organisationId: string | null; locationId: string | null }[];
      };
      const m = me.memberships.find((x) => x.organisationId && x.locationId)!;
      const base = `/api/orgs/${m.organisationId}/locations/${m.locationId}`;
      const r = (await (await fetch(`${base}/reservations/${reservationId}`)).json()) as {
        version: number;
        zoneId: string;
      };
      const res = await fetch(`${base}/reservations/${reservationId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ version: r.version, patch: { seat: { type: 'zone', id: r.zoneId } } }),
      });
      return [res.status, ((await res.json()) as { error: { code: string } }).error.code];
    }, id!);
    expect(status).toEqual([409, 'ASSIGNMENT_LOCKED']);

    await page.reload();
    await openAdvanced(page);
    await editor.getByRole('button', { name: 'Meer acties' }).click();
    await page.getByRole('menuitem', { name: 'Tafel ontgrendelen' }).click();
    await expect(page.getByText('Tafel ontgrendeld.')).toBeVisible();
    await expect(seat).toBeEnabled();
    await editor.getByRole('tab', { name: 'Historie' }).click();
    await expect(editor.getByText('Tafel vastgezet')).toBeVisible();
    await expect(editor.getByText('Tafel ontgrendeld')).toBeVisible();
  });

  test('Floor Staff sees the work list but cannot assign', async ({ page }) => {
    await signedIn(page, env.people.floorStaff);
    await page.goto(`/l/${UTRECHT}/assign?period=week`);
    await expect(page.getByRole('heading', { name: 'Nog toe te wijzen' })).toBeVisible();
    await expect(page.getByRole('button', { name: /best passende vrije tafel/ })).toHaveCount(0);
  });
});

test.describe('the floor overview and walk-ins', () => {
  test('a walk-in in three clicks, seated straight away on the floor overview; the card opens it', async ({ page }) => {
    await signedIn(page, env.people.admin);
    await page.goto(`/l/${AMERSFOORT}/floor`);
    await expect(page.getByRole('heading', { name: 'Tafels' })).toBeVisible();
    const tiles = page.getByRole('list', { name: 'Tafels van Zaal' });
    await expect(tiles.getByRole('listitem')).toHaveCount(4);
    const before = await tiles.locator('.ftile.bezet').count();

    await page.getByRole('button', { name: /^Walk-in/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Walk-in plaatsen' });
    await dialog.getByRole('button', { name: '3 gasten' }).click();
    const place = dialog.getByRole('button', { name: /^Walk-in plaatsen aan A\d$/ }).first();
    const table = (await place.getAttribute('aria-label'))!.replace('Walk-in plaatsen aan ', '');
    await place.click();
    await expect(page.getByText(`Walk-in van 3 op ${table}.`)).toBeVisible();
    await expect(dialog).toHaveCount(0);
    await expect(tiles.locator('.ftile.bezet')).toHaveCount(before + 1);
    const tile = tiles.getByRole('button', { name: new RegExp(`^${table}, bezet: Walk-in, 3 gasten$`) });
    await tile.click();
    // FEAT-024 P4 (prototype SCR.floor): the reservation opens in the right pane of Tables itself.
    await expect(page).toHaveURL(/\/floor\?.*r=/);
    // The guest is seated: the simple panel's next step is to free the table (DR-202).
    await expect(page.locator('.edcard').getByRole('button', { name: 'Tafel vrij' })).toBeVisible();
  });

  test('a free table starts a reservation at that table; Escape closes the walk-in panel', async ({ page }) => {
    await signedIn(page, env.people.admin);
    await page.goto(`/l/${AMERSFOORT}/floor?date=${DATE}`);
    // Another day: no walk-ins.
    await expect(page.getByRole('button', { name: /^Walk-in/ })).toHaveCount(0);
    await page.getByRole('button', { name: 'A3, vrij' }).click();
    await expect(page.getByRole('heading', { name: 'Nieuwe reservering' })).toBeVisible();
    // FEAT-023: the tile opens the quick panel with that table chosen; its table row names it.
    await expect(page.locator('.qp').getByRole('button', { name: /^Tafel A3 / })).toBeVisible();

    await page.goto(`/l/${AMERSFOORT}/floor`);
    await page.getByRole('button', { name: /^Walk-in/ }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  // FEAT-017 (DR-142): a phone (≤ 560 px) no longer offers the floor or the work list; the narrowest
  // window that shows them, 600 px, is checked instead (phone.e2e.ts covers the phone).
  test('in English, at a narrow window and tablet width, nothing sticks out', async ({ page }) => {
    await signedIn(page, env.people.admin);
    await page.goto(`/l/${AMERSFOORT}/floor`);
    await language(page, 'English');
    try {
      await expect(page.getByRole('heading', { name: 'Tables' })).toBeVisible();
      // OS-002: Assign is in the menu group Planning.
      await expect(
        (await openMenuGroup(page, 'Planning')).getByRole('link', { name: 'Assign', exact: true }),
      ).toBeVisible();
      await page.keyboard.press('Escape');
      for (const width of [600, 1024]) {
        await page.setViewportSize({ width, height: 844 });
        for (const path of ['floor', 'assign?period=week']) {
          await page.goto(`/l/${AMERSFOORT}/${path}`);
          await expect(page.locator('.resscreen h1')).toBeVisible();
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
        }
        await page.goto(`/l/${AMERSFOORT}/floor`);
        await page.getByRole('button', { name: /^Walk-in/ }).click();
        const dialog = page.getByRole('dialog', { name: 'Seat a walk-in' });
        await expect(dialog).toBeVisible();
        const box = (await dialog.boundingBox())!;
        expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
        await page.keyboard.press('Escape');
      }
    } finally {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(`/l/${AMERSFOORT}/floor`);
      await language(page, 'Nederlands');
    }
  });
});
