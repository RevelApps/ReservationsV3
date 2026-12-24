import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { signIn, openAdvanced } from './support/actions';
import { type Person, readEnvironment } from './support/environment';

// FEAT-016 end to end, against the real api and database: a manager changes a
// reservation's table and time; Reports → Log shows it with the old → new
// values and the manager's name; kind and text filters combine; the CSV holds
// the filtered rows; a row opens the reservation, whose History tab shows the
// same entries. A host has no Log tab and the server refuses the log (AC-5).

const env = readEnvironment();
const UTRECHT = env.locations.utrecht;
const DATE = new Date(Date.parse(`${env.dates.flow}T12:00:00Z`) + 10 * 86_400_000).toISOString().slice(0, 10);
const GUEST = 'Logboek Lotte';

async function signedIn(page: Page, person: Person) {
  await signIn(page, person);
  await expect(page).toHaveURL(/\/(l\/[^/]+\/reservations|select-location)/);
}

/** Books on one table and moves it to another at a later time, through the real API, as the signed-in user. */
async function bookAndMove(page: Page): Promise<{ id: string; from: string; to: string }> {
  return page.evaluate(
    async ({ location, date, guest }) => {
      const csrf = decodeURIComponent(document.cookie.match(/__Host-guestit_csrf=([^;]+)/)?.[1] ?? '');
      const me = (await (await fetch('/api/me')).json()) as { memberships: { organisationId: string | null }[] };
      const org = me.memberships.find((m) => m.organisationId)!.organisationId!;
      const base = `/api/orgs/${org}/locations/${location}`;
      const floor = (await (await fetch(`${base}/floor?date=${date}`)).json()) as {
        tables: { id: string; label: string; seats: number }[];
      };
      const tables = floor.tables.filter((t) => t.seats >= 2);
      const [a, b] = [tables[0]!, tables[1]!];
      const headers = { 'content-type': 'application/json', 'X-CSRF-Token': csrf };
      const made = await fetch(`${base}/reservations`, {
        method: 'POST',
        headers: { ...headers, 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({
          date,
          time: '18:00',
          partySize: 2,
          channel: 'counter',
          source: 'phone',
          seat: { type: 'table', id: a.id },
          guest: { name: guest },
        }),
      });
      if (made.status !== 201) throw new Error(`booking: ${made.status}`);
      const { reservation } = (await made.json()) as { reservation: { id: string; version: number } };
      const moved = await fetch(`${base}/reservations/${reservation.id}`, {
        method: 'PATCH',
        headers: { ...headers, 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({
          version: reservation.version,
          patch: { seat: { type: 'table', id: b.id }, time: '18:30' },
        }),
      });
      if (moved.status !== 200) throw new Error(`move: ${moved.status} ${await moved.text()}`);
      return { id: reservation.id, from: a.label, to: b.label };
    },
    { location: UTRECHT, date: DATE, guest: GUEST },
  );
}

test.describe('the activity log', () => {
  test('a manager traces a table change: filters, CSV, the reservation and its history', async ({ page }) => {
    await signedIn(page, env.people.manager);
    const moved = await bookAndMove(page);

    // OS-002: Rapportage is in the menu group Inzichten.
    await page.getByRole('navigation', { name: 'Hoofdmenu' }).getByRole('button', { name: 'Inzichten' }).click();
    await page.getByRole('group', { name: 'Inzichten' }).getByRole('link', { name: 'Rapportage' }).click();
    await page.getByRole('link', { name: 'Logboek' }).click();
    await expect(page).toHaveURL(new RegExp(`/l/${UTRECHT}/reports/log$`));
    await expect(page.getByText(/Elke wijziging aan een reservering wordt vastgelegd/)).toBeVisible();

    await page.getByRole('searchbox', { name: 'Zoeken in het logboek' }).fill('Logboek Lotte');
    const rows = page.locator('.lg-row');
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toContainText('Tafel gewijzigd');
    await expect(rows.first()).toContainText(`tafel ${moved.from} → ${moved.to}`);
    await expect(rows.first()).toContainText('tijd 18:00 → 18:30');
    await expect(rows.first()).toContainText(env.people.manager.name);
    await expect(rows.last()).toContainText('Reservering aangemaakt');
    await expect(rows.last()).toContainText('via Telefoon');

    // Kind and text combine; the CSV holds exactly those rows.
    await page.getByRole('group', { name: 'Soort activiteit' }).getByRole('button', { name: 'Nieuw' }).click();
    await expect(rows).toHaveCount(1);
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: /Exporteren \(csv\)/ }).click();
    const file = readFileSync((await (await download).path())!, 'utf8').replace(/^\uFEFF/, '');
    const lines = file.trim().split('\r\n');
    expect(lines[0]).toContain('Tijdstip');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('reservation.create');
    expect(lines[1]).toContain(GUEST);

    // A row opens the reservation on its day; its History tab shows the same entries.
    await page.getByRole('group', { name: 'Soort activiteit' }).getByRole('button', { name: 'Alles' }).click();
    await expect(rows).toHaveCount(2);
    await rows.first().click();
    await expect(page).toHaveURL(new RegExp(`/reservations\\?date=${DATE}&r=${moved.id}`));
    await openAdvanced(page);
    await page.getByRole('tab', { name: 'Historie' }).click();
    await expect(page.getByText('Tafel gewijzigd')).toBeVisible();
    await expect(page.getByText(`tafel ${moved.from} → ${moved.to} · tijd 18:00 → 18:30 · jij`)).toBeVisible();
  });

  test('a host has no Log tab, and the server refuses the log', async ({ page }) => {
    await signedIn(page, env.people.host);
    await page.goto(`/l/${UTRECHT}/reports`);
    await expect(page.getByRole('heading', { name: 'Rapportage' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Logboek' })).toHaveCount(0);
    const status = await page.evaluate(async (location) => {
      const me = (await (await fetch('/api/me')).json()) as { memberships: { organisationId: string | null }[] };
      const org = me.memberships.find((m) => m.organisationId)!.organisationId!;
      return (await fetch(`/api/orgs/${org}/locations/${location}/activity?from=2026-01-01&to=2026-01-02`)).status;
    }, UTRECHT);
    expect(status).toBe(403);
  });
});
