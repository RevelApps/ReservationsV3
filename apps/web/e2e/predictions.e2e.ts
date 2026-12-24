import { expect, type Page, test } from '@playwright/test';
import { signIn, chooseLanguage, openAdvanced } from './support/actions';
import { type Person, readEnvironment, sql } from './support/environment';

// Block B21b end to end, against the real api and database: a booking records
// its advisory predictions in the same transaction, the reservation editor
// shows the predicted stay while the booking keeps its own length (register
// DR-89 a), the reports page shows the table planner's figures (OPT-010) and
// today's expected guests (PRED-002, shown only), and Floor Staff — without
// prediction.read — never ask for predictions.

const env = readEnvironment();
const UTRECHT = env.locations.utrecht;
// A day of its own: five days after the B17 flows' day (B18 uses +2 and +3, B20 +4).
const DATE = new Date(Date.parse(`${env.dates.flow}T12:00:00Z`) + 5 * 86_400_000).toISOString().slice(0, 10);

async function signedIn(page: Page, person: Person) {
  await signIn(page, person);
  await expect(page).toHaveURL(/\/(l\/[^/]+\/reservations|select-location)/);
}

/** Books one reservation on K1 through the real API; returns its id and planned stay. */
async function book(page: Page, name: string, time: string): Promise<{ id: string; durationMinutes: number }> {
  return page.evaluate(
    async ({ location, date, name, time }) => {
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
          time,
          partySize: 2,
          channel: 'counter',
          source: 'phone',
          seat: { type: 'table', id: floor.tables.find((t) => t.label === 'K1')!.id },
          guest: { name },
        }),
      });
      if (res.status !== 201) throw new Error(`booking ${name}: ${res.status}`);
      const { reservation } = (await res.json()) as { reservation: { id: string; durationMinutes: number } };
      return { id: reservation.id, durationMinutes: reservation.durationMinutes };
    },
    { location: UTRECHT, date: DATE, name, time },
  );
}

test.describe('predictions and the table planner’s figures', () => {
  test('a booking records its predictions; the editor shows the predicted stay, advisory', async ({ page }) => {
    await signedIn(page, env.people.manager);
    const booked = await book(page, 'Voorspelling Pim', '18:00');
    const rows = await sql<{ kind: string; source: string; value: string }>(
      env.ownerUrl,
      'SELECT kind, source, value FROM prediction WHERE subject_id = $1 ORDER BY kind',
      [booked.id],
    );
    // Without history only the stay is predicted: the planned length (source default).
    expect(rows).toEqual([{ kind: 'duration', source: 'default', value: `${booked.durationMinutes}.0000` }]);
    const decision = await sql<{ predicted_duration_min: number; n: number }>(
      env.ownerUrl,
      `SELECT predicted_duration_min, cardinality(prediction_ids) AS n FROM optimizer_decision
        WHERE reservation_id = $1 AND kind = 'assignment'`,
      [booked.id],
    );
    expect(decision).toEqual([{ predicted_duration_min: booked.durationMinutes, n: 1 }]);

    await page.goto(`/l/${UTRECHT}/reservations?date=${DATE}&r=${booked.id}`);
    await openAdvanced(page);
    await expect(page.getByTestId('predicted-stay')).toContainText(
      `Verwachte verblijfsduur ${booked.durationMinutes} min`,
    );
  });

  test('the reports page shows the table planner and today’s expected guests; English', async ({ page }) => {
    await signedIn(page, env.people.manager);
    await page.goto(`/l/${UTRECHT}/reports`);
    const planner = page.getByRole('list', { name: 'Tafelplanner' });
    await expect(planner.getByRole('listitem')).toHaveCount(9);
    await expect(planner).toContainText('Voorstellen toegepast');
    await expect(page.getByRole('heading', { name: 'Verwachte gasten vandaag' })).toBeVisible();
    await chooseLanguage(page, 'English');
    await expect(page.getByRole('list', { name: 'Table planner' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Expected guests today' })).toBeVisible();
    await chooseLanguage(page, 'Nederlands');
  });

  test('Floor Staff never ask for predictions, and the server refuses them', async ({ page }) => {
    const asked: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/predictions')) asked.push(r.url());
    });
    await signedIn(page, env.people.floorStaff);
    await page.goto(`/l/${UTRECHT}/reservations?date=${DATE}`);
    await expect(page.getByRole('heading', { name: 'Reserveringen' })).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(asked).toEqual([]);
    const status = await page.evaluate(
      async ({ location, date }) => {
        const me = (await (await fetch('/api/me')).json()) as { memberships: { organisationId: string | null }[] };
        const org = me.memberships.find((m) => m.organisationId)!.organisationId!;
        return (await fetch(`/api/orgs/${org}/locations/${location}/predictions?date=${date}`)).status;
      },
      { location: UTRECHT, date: DATE },
    );
    expect(status).toBe(403);
  });
});
