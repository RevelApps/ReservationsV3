import { expect, test } from '@playwright/test';
import { signIn } from './support/actions';
import { readEnvironment, sql } from './support/environment';

// FEAT-024 P8 part 3 end to end, against the real api and database: Length
// of stay and Arrival management as in the prototype v48. The manager gives
// one party size its own range and adds an arrival window from the week grid;
// each change is saved on its own with the version. Afterwards both records
// are cleaned up (the Sunday window, the rule for 13), so the other suites see Utrecht as before.

const env = readEnvironment();
const UTRECHT = env.locations.utrecht;

test.beforeAll(async () => {
  const rows = await sql<{ n: string }>(
    env.ownerUrl,
    'SELECT count(*) AS n FROM arrival_window WHERE location_id = $1 AND weekday = 7',
    [UTRECHT],
  );
  // The Sunday column must start empty for the test to know where "+ Window" lands.
  expect(Number(rows[0]!.n)).toBe(0);
});

test.afterAll(async () => {
  await sql(env.ownerUrl, 'DELETE FROM arrival_window WHERE location_id = $1 AND weekday = 7', [UTRECHT]);
  await sql(env.ownerUrl, 'DELETE FROM stay_party_rule WHERE location_id = $1 AND party_size = 13', [UTRECHT]);
});

test('a party size gets its own range and Sunday gets an arrival window, without a Save button', async ({ page }) => {
  await signIn(page, env.people.manager);
  await expect(page).toHaveURL(/\/(l\/[^/]+\/reservations|select-location)/);

  await page.goto(`/l/${UTRECHT}/settings/stay`);
  const table = page.getByRole('table', { name: 'Verblijfsduur' });
  await table.getByRole('button', { name: 'Verblijfsduur voor 13 gasten bewerken' }).click();
  await table.getByLabel('Kortste verblijf voor 13 gasten').selectOption('180');
  await table.getByLabel('Langste verblijf voor 13 gasten').selectOption('240');
  await table.getByRole('button', { name: 'Verblijfsduur voor 13 gasten opslaan' }).click();
  await expect(page.getByText('Verblijfsduur voor 13 gasten opgeslagen.')).toBeVisible();
  const rule = await sql<{ min_minutes: number; max_minutes: number }>(
    env.ownerUrl,
    'SELECT min_minutes, max_minutes FROM stay_party_rule WHERE location_id = $1 AND party_size = 13',
    [UTRECHT],
  );
  expect(rule[0]).toEqual({ min_minutes: 180, max_minutes: 240 });

  await page.goto(`/l/${UTRECHT}/settings/arrival`);
  const sunday = page.getByRole('group', { name: 'Zondag' });
  await sunday.getByRole('button', { name: 'Venster toevoegen op Zondag' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: '17:30 – 17:59' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Maximaal aantal gasten hoger' }).click();
  await expect
    .poll(async () =>
      (
        await sql<{ max_guests: number }>(
          env.ownerUrl,
          'SELECT max_guests FROM arrival_window WHERE location_id = $1 AND weekday = 7',
          [UTRECHT],
        )
      ).map((r) => r.max_guests),
    )
    .toEqual([92]);
  await expect(sunday.getByText('92 gasten in 1 venster')).toBeVisible();
});
