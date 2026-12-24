import { expect, type Page, test } from '@playwright/test';
import { signIn, chooseLanguage, openAdvanced } from './support/actions';
import { type Person, readEnvironment } from './support/environment';

// Block B20 end to end, against the real api and database: a booking without
// a table gets a suggestion on the "to be assigned" screen; applying it gives
// the table through the plan application (nothing changes before), and the
// reservation editor explains why that table — in Dutch and English. The floor
// comes from e2e/support/environment.ts (addFloor): Utrecht has Kamer K1, K2
// (4) and Serre S1, S2 (2) with Diner 17:00–21:45.

const env = readEnvironment();
const UTRECHT = env.locations.utrecht;
// A day of its own: four days after the B17 flows' day (B18 uses +2 and +3).
const DATE = new Date(Date.parse(`${env.dates.flow}T12:00:00Z`) + 4 * 86_400_000).toISOString().slice(0, 10);

async function signedIn(page: Page, person: Person) {
  await signIn(page, person);
  await expect(page).toHaveURL(/\/(l\/[^/]+\/reservations|select-location)/);
}

/** Books one reservation without a table in Serre through the real API; returns its id. */
async function bookWithoutTable(page: Page, name: string, time: string): Promise<string> {
  return page.evaluate(
    async ({ location, date, name, time }) => {
      const csrf = decodeURIComponent(document.cookie.match(/__Host-guestit_csrf=([^;]+)/)?.[1] ?? '');
      const me = (await (await fetch('/api/me')).json()) as { memberships: { organisationId: string | null }[] };
      const org = me.memberships.find((m) => m.organisationId)!.organisationId!;
      const base = `/api/orgs/${org}/locations/${location}`;
      const floor = (await (await fetch(`${base}/floor?date=${date}`)).json()) as {
        zones: { id: string; name: string }[];
      };
      const res = await fetch(`${base}/reservations`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({
          date,
          time,
          partySize: 2,
          channel: 'counter',
          source: 'phone',
          seat: { type: 'zone', id: floor.zones.find((z) => z.name === 'Serre')!.id },
          guest: { name },
        }),
      });
      if (res.status !== 201) throw new Error(`booking ${name}: ${res.status}`);
      return ((await res.json()) as { reservation: { id: string } }).reservation.id;
    },
    { location: UTRECHT, date: DATE, name, time },
  );
}

test.describe('suggestions and why this table', () => {
  test('a booking without a table: the suggestion, applied by staff, then explained', async ({ page }) => {
    await signedIn(page, env.people.manager);
    const id = await bookWithoutTable(page, 'Voorstel Vera', '19:00');
    await page.goto(`/l/${UTRECHT}/assign?date=${DATE}&service=${await serviceOf(page)}`);
    const vera = page
      .getByRole('region', { name: /Voorstellen/ })
      .getByRole('listitem')
      .filter({ hasText: 'Voorstel Vera' });
    await expect(vera).toContainText('Geeft een boeking zonder tafel een tafel.');
    await vera.getByRole('button', { name: 'Toepassen' }).click();
    await expect(page.getByText('Voorstel toegepast.')).toBeVisible();

    await page.goto(`/l/${UTRECHT}/reservations?date=${DATE}&r=${id}`);
    await openAdvanced(page);
    await page.getByRole('tab', { name: 'Waarom deze tafel' }).click();
    await expect(page.getByText(/komt uit een toegepast voorstel\./)).toBeVisible();
    const why = page.getByRole('list', { name: 'Waarom deze tafel' });
    await expect(why.getByRole('listitem').first()).toContainText('gekozen');

    // The editor is a slide-over above the screen (DR-116): close it, switch the language, open it again.
    await page.keyboard.press('Escape');
    await chooseLanguage(page, 'English');
    await page.goto(`/l/${UTRECHT}/reservations?date=${DATE}&r=${id}`);
    await openAdvanced(page);
    await expect(page.getByRole('tab', { name: 'Why this table' })).toBeVisible();
    await page.keyboard.press('Escape');
    await chooseLanguage(page, 'Nederlands');
  });
});

/** The id of Utrecht's dinner service on DATE, from the operational day. */
async function serviceOf(page: Page): Promise<string> {
  return page.evaluate(
    async ({ location, date }) => {
      const me = (await (await fetch('/api/me')).json()) as { memberships: { organisationId: string | null }[] };
      const org = me.memberships.find((m) => m.organisationId)!.organisationId!;
      const day = (await (
        await fetch(`/api/orgs/${org}/locations/${location}/operational-day?businessDate=${date}`)
      ).json()) as { services: { serviceId: string }[] };
      return day.services[0]!.serviceId;
    },
    { location: UTRECHT, date: DATE },
  );
}
