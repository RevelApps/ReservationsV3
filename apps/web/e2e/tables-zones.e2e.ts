import { expect, test } from '@playwright/test';
import { signIn } from './support/actions';
import { readEnvironment, sql } from './support/environment';

// FEAT-024 P8 end to end, against the real api and database: Tables & zones
// as in the prototype v48. The manager makes a zone, two tables and a
// combination without a Save button — each change is saved on its own — and
// switches the zone off from the list. Afterwards everything is archived, so
// the other suites see Utrecht as before.

const env = readEnvironment();
const UTRECHT = env.locations.utrecht;
const run = Date.now().toString(36);
const ZONE = `Veranda ${run}`;
const COMBO = `Lang ${run}`;

test.afterAll(async () => {
  const zone = `SELECT id FROM zone WHERE location_id = $1 AND name = $2`;
  await sql(
    env.ownerUrl,
    `UPDATE table_combination SET archived_at = now() WHERE archived_at IS NULL AND zone_id IN (${zone})`,
    [UTRECHT, ZONE],
  );
  await sql(
    env.ownerUrl,
    `UPDATE floor_table SET archived_at = now() WHERE archived_at IS NULL AND zone_id IN (${zone})`,
    [UTRECHT, ZONE],
  );
  await sql(env.ownerUrl, 'UPDATE zone SET archived_at = now() WHERE location_id = $1 AND name = $2', [UTRECHT, ZONE]);
});

const table = async (label: string) =>
  (
    await sql<{ shape: string; seats: number; version: number }>(
      env.ownerUrl,
      `SELECT t.shape, t.seats, t.version FROM floor_table t JOIN zone z ON z.id = t.zone_id
        WHERE z.location_id = $1 AND z.name = $2 AND t.label = $3 AND t.archived_at IS NULL`,
      [UTRECHT, ZONE, label],
    )
  )[0];

test('a zone, its tables and a combination are made and changed without a Save button', async ({ page }) => {
  await signIn(page, env.people.manager);
  await expect(page).toHaveURL(/\/(l\/[^/]+\/reservations|select-location)/);
  await page.goto(`/l/${UTRECHT}/settings/zones`);
  await expect(page.getByRole('heading', { name: 'Hoe grote groepen bij je terechtkunnen' })).toBeVisible();

  // The zone: saved once it has a name.
  await page.getByRole('button', { name: 'Zone', exact: true }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^Naam/).fill(ZONE);
  await dialog.getByLabel(/^Naam/).press('Enter');
  await expect(dialog.getByRole('heading', { name: '3. Tafels in deze zone' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Sluiten' }).click();

  // Two tables in it; the shape and the maximum are saved as they change.
  await page.getByRole('tab', { name: 'Tafels' }).click();
  await expect(page).toHaveURL(/tab=tables/);
  await expect(page.getByRole('tab', { name: 'Tafels' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: new RegExp(`^${ZONE}`) }).click();
  for (const label of ['V1', 'V2']) {
    await page.getByRole('button', { name: 'Tafel', exact: true }).click();
    dialog = page.getByRole('dialog');
    await dialog.getByLabel(/^Naam of nummer/).fill(label);
    await dialog.getByLabel(/^Naam of nummer/).press('Enter');
    await expect(dialog.getByRole('heading', { name: '4. In combinaties' })).toBeVisible();
  }
  await dialog.getByRole('combobox', { name: 'Soort' }).selectOption('round');
  await dialog.getByRole('button', { name: 'Maximaal hoger' }).click();
  await expect.poll(async () => (await table('V2'))?.shape).toBe('round');
  await expect.poll(async () => (await table('V2'))?.seats).toBe(3);
  expect((await table('V2'))!.version).toBe(3);

  // A combination of both, made from the table.
  await dialog.getByRole('button', { name: 'Combinatie met deze tafel' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^Naam/).fill(COMBO);
  await dialog.getByLabel(/^Naam/).press('Tab');
  await expect(dialog.getByText('Kies minstens twee tafels')).toBeVisible();
  await dialog.getByRole('button', { name: 'Tafel V1 toevoegen' }).click();
  const linked = async () =>
    Number(
      (
        await sql<{ n: string }>(
          env.ownerUrl,
          `SELECT count(*) AS n FROM combination_table ct JOIN table_combination c ON c.id = ct.combination_id
            WHERE c.name = $1 AND c.archived_at IS NULL`,
          [COMBO],
        )
      )[0]!.n,
    );
  await expect.poll(linked).toBe(2);
  await expect(dialog.getByText('Opgeslagen')).toBeVisible();
  await dialog.getByRole('button', { name: 'Sluiten' }).click();
  await expect(page.getByRole('table', { name: 'Combinaties' }).getByText(/^(V1, V2|V2, V1)$/)).toBeVisible();

  // The zone switched off from the list.
  await page.getByRole('tab', { name: 'Zones' }).click();
  await page.getByRole('switch', { name: `Zone ${ZONE} online boekbaar` }).click();
  await expect
    .poll(
      async () =>
        (
          await sql<{ online_bookable: boolean }>(
            env.ownerUrl,
            'SELECT online_bookable FROM zone WHERE location_id = $1 AND name = $2',
            [UTRECHT, ZONE],
          )
        )[0]?.online_bookable,
    )
    .toBe(false);
});
