import { expect, type Page, test } from '@playwright/test';
import { signIn } from './support/actions';
import { readEnvironment, sql } from './support/environment';

// FEAT-013 end to end, against the real api and database: the manager adds a
// zone with one table and a reservation on it (through the real API), opens
// Settings → Tables and zones, asks to remove the zone, sees the inline count
// (1 upcoming reservation), confirms, reads "1 moved, 0 to assign", and the
// reservation sits at another table at the same time (AC-2, AC-3). Undo puts
// the zone and the reservation back (AC-4). Afterwards the reservation is
// cancelled and the zone archived, so the other suites see Utrecht as before.

const env = readEnvironment();
const UTRECHT = env.locations.utrecht;
const run = Date.now().toString(36);
const ZONE = `Patio ${run}`;
// Day 76 ahead: no other suite books there.
const DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(Date.now() + 76 * 86_400_000);
let reservationId = '';

test.afterAll(async () => {
  if (reservationId) {
    await sql(env.ownerUrl, `UPDATE reservation SET booking_status = 'cancelled', cancelled_at = now() WHERE id = $1`, [
      reservationId,
    ]);
    await sql(
      env.ownerUrl,
      'DELETE FROM table_occupancy o USING table_assignment a WHERE a.id = o.assignment_id AND a.reservation_id = $1',
      [reservationId],
    );
  }
  await sql(
    env.ownerUrl,
    `UPDATE floor_table SET archived_at = now() WHERE archived_at IS NULL
        AND zone_id IN (SELECT id FROM zone WHERE location_id = $1 AND name = $2)`,
    [UTRECHT, ZONE],
  );
  await sql(
    env.ownerUrl,
    'UPDATE zone SET archived_at = now() WHERE location_id = $1 AND name = $2 AND archived_at IS NULL',
    [UTRECHT, ZONE],
  );
});

/** The zone, its table and one reservation on it, through the real API as the signed-in manager. */
function prepare(page: Page): Promise<{ reservationId: string; tableId: string }> {
  return page.evaluate(
    async ({ location, date, zone }) => {
      const csrf = decodeURIComponent(document.cookie.match(/__Host-guestit_csrf=([^;]+)/)?.[1] ?? '');
      const me = (await (await fetch('/api/me')).json()) as { memberships: { organisationId: string | null }[] };
      const org = me.memberships.find((m) => m.organisationId)!.organisationId!;
      const base = `/api/orgs/${org}/locations/${location}`;
      const post = async (path: string, body: object) => {
        const res = await fetch(`${base}${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() },
          body: JSON.stringify(body),
        });
        if (res.status !== 201) throw new Error(`${path}: ${res.status} ${await res.text()}`);
        return res.json();
      };
      const made = (await post('/zones', { name: zone })) as { id: string };
      const table = (await post('/tables', { zoneId: made.id, label: 'P1', seats: 2 })) as { id: string };
      const booked = (await post('/reservations', {
        date,
        time: '18:00',
        partySize: 2,
        channel: 'counter',
        source: 'phone',
        seat: { type: 'table', id: table.id },
        guest: { name: 'Patio Piet' },
      })) as { reservation: { id: string } };
      return { reservationId: booked.reservation.id, tableId: table.id };
    },
    { location: UTRECHT, date: DATE, zone: ZONE },
  );
}

const seatOf = async (id: string) =>
  (
    await sql<{ table_id: string | null; time: string }>(
      env.ownerUrl,
      `SELECT a.table_id, to_char(r.start_at AT TIME ZONE 'Europe/Amsterdam', 'HH24:MI') AS time
         FROM reservation r LEFT JOIN table_assignment a ON a.reservation_id = r.id AND a.active
        WHERE r.id = $1`,
      [id],
    )
  )[0]!;

test('removing a zone relocates its reservation, and Undo puts it back', async ({ page }) => {
  await signIn(page, env.people.manager);
  await expect(page).toHaveURL(/\/(l\/[^/]+\/reservations|select-location)/);
  const prepared = await prepare(page);
  reservationId = prepared.reservationId;

  await page.goto(`/l/${UTRECHT}/settings/zones`);
  await page.getByRole('button', { name: `Zone ${ZONE} wijzigen` }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Zone verwijderen' }).click();
  const check = dialog.getByRole('region', { name: `${ZONE} verwijderen?` });
  await expect(check.getByText('1 komende reservering verplaatst')).toBeVisible();
  await expect(check.getByText('1 tafel gearchiveerd')).toBeVisible();
  await check.getByRole('button', { name: 'Verwijderen en reserveringen verplaatsen' }).click();

  await expect(page.getByText(`${ZONE} verwijderd: 1 verplaatst, 0 toe te wijzen`)).toBeVisible();
  await expect(page.getByRole('button', { name: `Zone ${ZONE} wijzigen` })).toHaveCount(0);
  const moved = await seatOf(reservationId);
  expect(moved.table_id).not.toBeNull();
  expect(moved.table_id).not.toBe(prepared.tableId);
  expect(moved.time).toBe('18:00');

  await page.getByRole('button', { name: 'Ongedaan maken' }).click();
  await expect(page.getByText(`${ZONE} is terug, met de reserveringen`)).toBeVisible();
  await expect(page.getByRole('button', { name: `Zone ${ZONE} wijzigen` })).toBeVisible();
  expect((await seatOf(reservationId)).table_id).toBe(prepared.tableId);
});
