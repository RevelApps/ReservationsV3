import { type Browser, expect, test } from '@playwright/test';
import { signIn } from './support/actions';
import { readEnvironment, sql } from './support/environment';

// FEAT-020 end to end, against the real api and database: the organisation
// admin limits a reservation type to the weekend, last arrival 20:00, in the
// settings (quick pick, copy Saturday to Sunday, summary); a guest on the
// booking widget does not see the type on a Wednesday, sees it on a Saturday,
// is offered no time after 20:00 for it, and books it (AC-1, AC-2, AC-7).
// Amersfoort only (one zone, open all day); the widget question and the type
// are switched off again afterwards, so the other suites book as before.

const env = readEnvironment();
const AMERSFOORT = env.locations.amersfoort;
const run = Date.now().toString(36);
const TYPE = `Weekendbrunch ${run}`;
let slug = '';

/** The first date at least `from` days ahead that falls on the ISO weekday (Europe/Amsterdam). */
function nextWeekday(weekday: number, from: number): string {
  for (let days = from; days < from + 7; days += 1) {
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(
      Date.now() + days * 86_400_000,
    );
    const day = new Date(`${date}T12:00:00Z`).getUTCDay() || 7;
    if (day === weekday) return date;
  }
  throw new Error('no such weekday');
}
// Days 56–62 ahead: no other suite books there.
const WEDNESDAY = nextWeekday(3, 56);
const SATURDAY = nextWeekday(6, 56);

test.beforeAll(async () => {
  const [row] = await sql<{ public_slug: string }>(env.ownerUrl, 'SELECT public_slug FROM location WHERE id = $1', [
    AMERSFOORT,
  ]);
  slug = row!.public_slug;
});

test.afterAll(async () => {
  await sql(
    env.ownerUrl,
    'UPDATE location_widget_settings SET reservation_types_enabled = false WHERE location_id = $1',
    [AMERSFOORT],
  );
  await sql(env.ownerUrl, 'UPDATE reservation_type SET active = false WHERE location_id = $1 AND name = $2', [
    AMERSFOORT,
    TYPE,
  ]);
});

async function guestPage(browser: Browser, ip: string) {
  const context = await browser.newContext({
    locale: 'nl-NL',
    viewport: { width: 1280, height: 900 },
    extraHTTPHeaders: { 'X-Forwarded-For': ip },
  });
  return context.newPage();
}

test('a weekend type with a last arrival: set in the settings, followed by the booking widget', async ({
  page,
  browser,
}) => {
  await signIn(page, env.people.admin);
  await expect(page).toHaveURL(/\/(l\/[^/]+\/reservations|select-location)/);
  await page.goto(`/l/${AMERSFOORT}/settings/rtypes`);
  await page.getByRole('button', { name: /^Type/ }).click();
  await page.getByLabel(/^Naam\b(?! ·)/).fill(TYPE);
  await page.getByRole('group', { name: 'Snelkeuze dagen' }).getByRole('button', { name: 'Weekend' }).click();
  await page.getByRole('combobox', { name: 'zaterdag: laatste aankomst' }).selectOption('20:00');
  await page.getByRole('button', { name: 'Tijden van zaterdag ook op zondag' }).click();
  await expect(page.getByText(/Te reserveren: za en zo tot 20:00\./)).toBeVisible();
  // FEAT-024 P9: every change is saved on its own (DR-161 b); no Save button.
  const row = page.getByRole('row').filter({ hasText: TYPE });
  await expect(row).toContainText('za en zo tot 20:00');

  // The question in the widget (block B29), as the reservation types suite switches it.
  await sql(
    env.ownerUrl,
    `INSERT INTO location_widget_settings (organisation_id, location_id, reservation_types_enabled)
     SELECT organisation_id, id, true FROM location WHERE id = $1
     ON CONFLICT (location_id) DO UPDATE SET reservation_types_enabled = true`,
    [AMERSFOORT],
  );

  const guest = await guestPage(browser, `198.51.100.${200 + (Date.now() % 50)}`);
  await guest.goto(`/book/${slug}?date=${WEDNESDAY}`);
  await expect(guest.getByRole('heading', { name: 'Reserveer je tafel', level: 1 })).toBeVisible();
  // AC-1: not offered on a Wednesday.
  await expect(guest.getByRole('radio', { name: TYPE })).toHaveCount(0);

  await guest.goto(`/book/${slug}?date=${SATURDAY}`);
  const question = guest.getByRole('radiogroup', { name: /Waar kom je voor/ });
  await question.getByRole('radio', { name: TYPE }).click();
  await expect(question.getByRole('radio', { name: TYPE })).toHaveAttribute('aria-checked', 'true');
  const times = guest.getByRole('group', { name: 'Beschikbare tijden' }).getByRole('button');
  await expect(times.first()).toBeVisible();
  // B37: the first screen shows a spread of times; open them all to read the last one.
  const all = guest.getByRole('button', { name: /^Alle tijden/ });
  if (await all.isVisible()) await all.click();
  const offered = (await times.allTextContents()).map((text) => text.trim().slice(0, 5));
  // AC-2: the last arrival is 20:00, though the restaurant is open all day.
  expect(offered.at(-1)).toBe('20:00');
  expect(offered).not.toContain('20:15');

  await times.filter({ hasText: '19:00' }).first().click();
  await guest.getByRole('button', { name: 'Verder' }).click();
  await expect(guest.getByRole('heading', { name: 'Je gegevens', level: 1 })).toBeVisible();
  const address = `brunch-${run}@e2e.invalid`;
  await guest.getByLabel('Naam', { exact: true }).fill('Brunch Bram');
  await guest.getByLabel('E-mailadres').fill(address);
  const phone = guest.getByLabel('Mobiel nummer');
  if (await phone.count()) await phone.fill('06 1234 5678');
  await guest.getByRole('button', { name: 'Reserveren' }).click();
  await expect(guest.getByRole('heading', { name: 'Je tafel staat klaar.', level: 1 })).toBeVisible();
  const [stored] = await sql<{ name: string }>(
    env.ownerUrl,
    `SELECT t.name FROM reservation r JOIN reservation_type t ON t.id = r.reservation_type_id WHERE r.guest_email = $1`,
    [address],
  );
  expect(stored?.name).toBe(TYPE);
});
