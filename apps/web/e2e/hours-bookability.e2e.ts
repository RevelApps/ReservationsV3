import { expect, test } from '@playwright/test';
import { signIn } from './support/actions';
import { readEnvironment, sql } from './support/environment';

// FEAT-024 P8 part 2 end to end, against the real api and database: Opening
// hours and Bookability as in the prototype v48. The manager adds a closing
// day without a Save button — description, part of the day, a notice with
// its own text — the guest sees the notice on the booking page, and the
// closure is listed on Bookability beside the availability calendar.
// Afterwards the closure is archived, so the other suites see Utrecht as before.

const env = readEnvironment();
const UTRECHT = env.locations.utrecht;
const run = Date.now().toString(36);
const NAME = `Besloten ${run}`;
const TEXT = `Vanaf 17:00 weer welkom ${run}`;

test.afterAll(async () => {
  await sql(
    env.ownerUrl,
    'UPDATE service_exception SET archived_at = now() WHERE location_id = $1 AND name = $2 AND archived_at IS NULL',
    [UTRECHT, NAME],
  );
});

const closure = async () =>
  (
    await sql<{
      closed_from: string | null;
      closed_to: string | null;
      guest_text: string | null;
      widget_notice: boolean;
    }>(
      env.ownerUrl,
      `SELECT to_char(closed_from, 'HH24:MI') AS closed_from, to_char(closed_to, 'HH24:MI') AS closed_to,
              guest_text, widget_notice
         FROM service_exception WHERE location_id = $1 AND name = $2 AND archived_at IS NULL`,
      [UTRECHT, NAME],
    )
  )[0];

test('a closing day for part of the day, with a notice the guest sees, saved without a Save button', async ({
  page,
}) => {
  await signIn(page, env.people.manager);
  await expect(page).toHaveURL(/\/(l\/[^/]+\/reservations|select-location)/);
  await page.goto(`/l/${UTRECHT}/settings/hours`);
  await expect(page.getByRole('heading', { name: 'Diensten per dag' })).toBeVisible();

  await page.getByRole('button', { name: 'Sluitingsdag', exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('We zijn op', { exact: false })).toBeVisible();
  await dialog.getByLabel(/^Omschrijving/).fill(NAME);
  await dialog.getByLabel(/^Omschrijving/).press('Tab');
  await expect.poll(async () => (await closure())?.widget_notice).toBe(true);
  await dialog.getByRole('switch', { name: 'Hele dag gesloten' }).click();
  await expect.poll(async () => (await closure())?.closed_from).toBe('14:00');
  expect((await closure())!.closed_to).toBe('17:00');
  await dialog.getByLabel('Eigen tekst (optioneel)').fill(TEXT);
  await dialog.getByLabel('Eigen tekst (optioneel)').press('Tab');
  await expect.poll(async () => (await closure())?.guest_text).toBe(TEXT);
  await expect(dialog.getByText('gesloten van 14:00 tot 17:00 uur.', { exact: false })).toBeVisible();

  // Bookability: the closure in the exceptions list, beside the calendar.
  await page.goto(`/l/${UTRECHT}/settings/avail`);
  await expect(page.getByRole('region', { name: 'Beschikbaarheidskalender' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Uitzonderingen' }).getByText(NAME)).toBeVisible();

  // The guest sees the notice on the booking page.
  const [row] = await sql<{ public_slug: string }>(env.ownerUrl, 'SELECT public_slug FROM location WHERE id = $1', [
    UTRECHT,
  ]);
  await page.goto(`/book/${row!.public_slug}`);
  await expect(page.getByText(TEXT)).toBeVisible();
  await expect(page.getByText('gesloten van 14:00 tot 17:00 uur.', { exact: false })).toBeVisible();
});
