import { expect, type Page, test } from '@playwright/test';
import { signIn } from './support/actions';
import { readEnvironment, sql } from './support/environment';

// FEAT-015 end to end, against the real api and database: the location
// manager opens Settings → Staff, gives the floor staff member "Reports"
// (step-up with the password), and the floor staff member opens Reports on
// the next page load (AC-1); "Back to the default" takes it away again, and
// the server refuses the report (AC-2, AC-3). Change and cancel cannot be
// switched on for Floor Staff (DR-133). The override is removed afterwards,
// so the other suites see the plain roles.

const env = readEnvironment();
const UTRECHT = env.locations.utrecht;
const { manager, floorStaff } = env.people;

let seededPin: string | null = null;

test.beforeAll(async () => {
  const rows = await sql<{ pin_hash: string }>(
    env.ownerUrl,
    `SELECT p.pin_hash FROM staff_pin p JOIN user_ u ON u.id = p.user_id WHERE u.email = $1`,
    [floorStaff.email],
  );
  seededPin = rows[0]?.pin_hash ?? null;
});

test.afterAll(async () => {
  await sql(
    env.ownerUrl,
    `DELETE FROM staff_permission_override o USING membership m, user_ u
     WHERE o.membership_id = m.id AND m.user_id = u.id AND u.email = $1`,
    [floorStaff.email],
  );
  // FEAT-024 P11: the other suites need the floor staff member active, with the seeded PIN.
  await sql(
    env.ownerUrl,
    `UPDATE membership m SET status = 'active', suspended_at = NULL, suspended_by = NULL FROM user_ u
     WHERE m.user_id = u.id AND u.email = $1 AND m.status = 'suspended'`,
    [floorStaff.email],
  );
  if (seededPin) {
    await sql(
      env.ownerUrl,
      `UPDATE staff_pin p SET pin_hash = $2 FROM user_ u WHERE p.user_id = u.id AND u.email = $1`,
      [floorStaff.email, seededPin],
    );
  }
});

async function confirmPassword(page: Page) {
  const panel = page.getByRole('region', { name: 'Bevestig met je wachtwoord' });
  await expect(panel).toBeVisible();
  await panel.getByLabel('Wachtwoord').fill(manager.password);
  await panel.getByRole('button', { name: 'Bevestigen' }).click();
}

const reportStatus = (page: Page) =>
  page.evaluate(async (location) => {
    const me = (await (await fetch('/api/me')).json()) as { memberships: { organisationId: string | null }[] };
    const org = me.memberships.find((m) => m.organisationId)!.organisationId!;
    return (await fetch(`/api/orgs/${org}/locations/${location}/reports/summary?from=2026-01-01&to=2026-01-02`)).status;
  }, UTRECHT);

test('the manager gives floor staff "Reports"; it applies at once and goes back to the default', async ({
  page,
  browser,
}) => {
  const floor = await (await browser.newContext({ locale: 'nl-NL' })).newPage();
  await signIn(floor, floorStaff);
  await floor.goto(`/l/${UTRECHT}/reservations`);
  expect(await reportStatus(floor)).toBe(403);

  await signIn(page, manager);
  await page.goto(`/l/${UTRECHT}/settings/staff`);
  await expect(page.getByRole('heading', { name: 'Medewerkers', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: floorStaff.name }).click();
  await expect(page.getByRole('switch', { name: 'Boekingen wijzigen' })).toBeDisabled();
  // FEAT-024 P11 (DR-161 b): autosave — the switch itself saves, after the step-up.
  await page.getByRole('switch', { name: 'Rapportage' }).click();
  await confirmPassword(page);
  await expect(page.getByText('1 afwijkend van de functie').first()).toBeVisible();
  await expect(page.getByText('Alle wijzigingen opgeslagen').first()).toBeVisible();

  // AC-1: the floor staff member's next request carries the permission; no new sign-in.
  await floor.goto(`/l/${UTRECHT}/reports`);
  await expect(floor.getByRole('heading', { name: 'Rapportage' })).toBeVisible();
  expect(await reportStatus(floor)).toBe(200);

  // AC-3 and AC-2: back to the default, and the server refuses again.
  await page.getByRole('button', { name: 'Terug naar de standaard van Bediening' }).click();
  await expect(page.getByRole('row').filter({ hasText: floorStaff.name })).not.toContainText('afwijkend');
  expect(await reportStatus(floor)).toBe(403);
});

test('the manager switches access off and on and gives a new PIN, shown once (FEAT-024 P11)', async ({
  page,
  browser,
}) => {
  const floor = await (await browser.newContext({ locale: 'nl-NL' })).newPage();
  await signIn(floor, floorStaff);
  await floor.goto(`/l/${UTRECHT}/reservations`);

  await signIn(page, manager);
  await page.goto(`/l/${UTRECHT}/settings/staff`);
  const access = page.getByRole('switch', { name: `Toegang ${floorStaff.name} actief` });
  await expect(access).toHaveAttribute('aria-checked', 'true');
  await access.click();
  await confirmPassword(page);
  await expect(page.getByText(`${floorStaff.name} kan niet meer inloggen.`)).toBeVisible();
  await expect(access).toHaveAttribute('aria-checked', 'false');
  // The floor staff member has no access any more: the location is gone from their memberships.
  const places = await floor.evaluate(async (location) => {
    const res = await fetch('/api/me');
    if (res.status !== 200) return res.status;
    const me = (await res.json()) as { memberships: { locationId: string | null }[] };
    return me.memberships.filter((m) => m.locationId === location).length;
  }, UTRECHT);
  expect([0, 401]).toContain(places);

  await access.click();
  await expect(page.getByText(`${floorStaff.name} kan weer inloggen.`)).toBeVisible();

  await page.getByRole('button', { name: floorStaff.name }).click();
  await page.getByRole('button', { name: 'Nieuwe pincode' }).first().click();
  const shown = page.getByRole('status').filter({ hasText: 'Nieuwe pincode voor' });
  await expect(shown).toBeVisible();
  await expect(shown.locator('.staffpin-code')).toHaveText(/^\d{6}$/);
});
