import { type Browser, expect, type Page, test } from '@playwright/test';
import { signIn, swipeDates } from './support/actions';
import { readEnvironment, sql } from './support/environment';

// FEAT-039 (DR-199) end to end, against the real api and database: guests use the booking widget and the
// manager reads Reports → Booking analysis. Runs only with BOOKING_ANALYSIS_LOCATIONS set for the api
// (e.g. `*`); without it the page says that measuring is off, which the last test checks instead.
// Measuring must never stop a guest: with the measurement route down the booking still goes through.

const env = readEnvironment();
const UTRECHT = env.locations.utrecht;
const measuring = Boolean(process.env.BOOKING_ANALYSIS_LOCATIONS);
const run = Date.now().toString(36);
const amsterdam = (days: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(Date.now() + days * 86_400_000);
// Days 40–41 ahead: no other spec books there.
const DAY = amsterdam(40);
let slug = '';

test.beforeAll(async () => {
  const [row] = await sql<{ public_slug: string }>(env.ownerUrl, 'SELECT public_slug FROM location WHERE id = $1', [
    UTRECHT,
  ]);
  slug = row!.public_slug;
});

async function guest(browser: Browser, ip: string, viewport: { width: number; height: number }, hasTouch = false) {
  const context = await browser.newContext({
    locale: 'nl-NL',
    viewport,
    screen: viewport,
    hasTouch,
    extraHTTPHeaders: { 'X-Forwarded-For': ip },
  });
  return context.newPage();
}

async function book(page: Page, who: string) {
  await page.goto(`/book/${slug}?date=${DAY}`);
  const first = page.getByRole('group', { name: 'Beschikbare tijden' }).getByRole('button').first();
  await expect(first).toBeVisible();
  await first.click();
  await page.getByRole('button', { name: /^Verder · / }).click();
  await page.getByLabel('Naam', { exact: true }).fill(who);
  await page.getByLabel('E-mailadres').fill(`${who.toLowerCase()}-${run}@e2e.invalid`);
  const phone = page.getByLabel('Mobiel nummer');
  if (await phone.count()) await phone.fill('06 1234 5678');
  await page.getByRole('button', { name: 'Reserveren' }).click();
  await expect(page.getByRole('heading', { name: 'Je tafel staat klaar.', level: 1 })).toBeVisible();
}

const cell = (page: Page, step: string) => page.locator(`[data-ba="funnel"] tr[data-step="${step}"] td`).first();

test.describe('booking analysis', () => {
  test.skip(!measuring, 'the api runs without BOOKING_ANALYSIS_LOCATIONS');

  test('three guests use the widget; the manager reads their attempts', async ({ browser, page }) => {
    // One books on a computer, one only looks on a phone, one books while the measurement route is down.
    const desktop = await guest(browser, '198.51.100.71', { width: 1280, height: 900 });
    await book(desktop, 'Analyse');
    const swipes = browser.browserType().name() === 'chromium';
    const phone = await guest(browser, '198.51.100.72', { width: 390, height: 844 }, swipes);
    await phone.goto(`/book/${slug}?date=${DAY}`);
    await expect(phone.getByRole('group', { name: 'Beschikbare tijden' }).getByRole('button').first()).toBeVisible();
    // The phone looks further: another week (a hint that the days shown did not fit). The swipe is its first action.
    if (swipes) await swipeDates(phone);
    else await phone.getByRole('button', { name: 'Volgende week' }).click();
    // Someone opens the widget with a date and does nothing: not an attempt, although the page searched.
    const passerBy = await guest(browser, '198.51.100.74', { width: 1280, height: 900 });
    await passerBy.goto(`/book/${slug}?date=${DAY}`);
    await expect(passerBy.getByRole('group', { name: 'Beschikbare tijden' }).getByRole('button').first()).toBeVisible();
    const outage = await guest(browser, '198.51.100.73', { width: 1280, height: 900 });
    await outage.route('**/attempt-events', (route) => route.abort());
    await book(outage, 'Storing');
    const booked = await sql<{ n: string }>(
      env.ownerUrl,
      "SELECT count(*) AS n FROM reservation WHERE guest_email LIKE $1 AND booking_status = 'confirmed'",
      [`%-${run}@e2e.invalid`],
    );
    expect(Number(booked[0]!.n)).toBe(2);
    // Let the widgets' last steps arrive.
    await desktop.waitForTimeout(500);
    // Close the phone's attempt: its steps an hour earlier, so it has been quiet for more than 30 minutes.
    await sql(
      env.ownerUrl,
      "UPDATE booking_attempt_event SET occurred_at = occurred_at - interval '1 hour' WHERE location_id = $1 AND device = 'mobile' AND occurred_at > now() - interval '15 minutes'",
      [UTRECHT],
    );

    await signIn(page, env.people.manager);
    await page.goto(`/l/${UTRECHT}/reports`);
    await page.getByRole('link', { name: 'Analyse', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/l/${UTRECHT}/reports/analysis`));
    await expect(page.locator('[data-analysis-status="measuring"]')).toBeVisible();
    // The searches and bookings are counted by the server, also for the guest whose widget steps were lost.
    await expect(cell(page, 'searched')).toHaveText('3');
    await expect(cell(page, 'confirmed')).toHaveText('2');
    // Each share names its count and its base.
    await expect(page.locator('[data-ba="funnel"]')).toContainText(' van ');
    await expect(page.locator('.ba-sentence')).toContainText('de widget vraagt geen voorkeurstijd');
    await expect(page.locator('[data-ba="funnel"] ~ .ba-notes')).toContainText(
      '1 poging bladerde naar een andere week',
    );
    // What is left on the table: the phone saw times, went quiet and did not book.
    await expect(page.locator('[data-ba="missed"] .ba-notes')).toContainText(
      '1 poging zag wel tijden en boekte niet, samen 2 gasten',
    );
    await page.screenshot({ path: 'test-results/booking-analysis-1440.png', fullPage: true });

    await page.setViewportSize({ width: 1024, height: 768 });
    await page.screenshot({ path: 'test-results/booking-analysis-1024.png', fullPage: true });

    // A filter on the device leaves only the phone's attempt.
    await page.getByLabel('Apparaat').selectOption('mobile');
    await expect(cell(page, 'searched')).toHaveText('1');
    await expect(cell(page, 'confirmed')).toHaveText('0');
  });
});

test('without measuring the page says so, and never shows a figure', async ({ page }) => {
  test.skip(measuring, 'the api measures');
  await signIn(page, env.people.manager);
  await page.goto(`/l/${UTRECHT}/reports/analysis`);
  await expect(page.locator('[data-analysis-status="off"]')).toContainText('Meting staat uit');
  await page.screenshot({ path: 'test-results/booking-analysis-off.png', fullPage: true });
});
