import { expect, type Locator, type Page, test } from '@playwright/test';
import { signIn, openAdvanced } from './support/actions';
import { type Person, readEnvironment } from './support/environment';

// Block B22b end to end, against the real api and database: the e-mail
// screen, a text of the location's own and back, a booking that queues its
// confirmation and plans its reminder (shown in the reservation's Messages
// tab, recipient masked), and the message log for Floor Staff (register
// DR-74). The e2e environment runs no worker, so messages stay queued here;
// sending, retries and the dispatch sweep are tested against the real worker
// runtime in apps/api/test/notifications.

const env = readEnvironment();
const UTRECHT = env.locations.utrecht;
const DATE = env.dates.flow;
const editor = (page: Page) => page.locator('.edcard');
const saved = (page: Page, text: string) => expect(page.getByText(text)).toBeVisible();

async function signedIn(page: Page, person: Person) {
  await signIn(page, person);
  await expect(page).toHaveURL(/\/(l\/[^/]+\/reservations|select-location)/);
}

async function choose(select: Locator, text: string) {
  let value: string | null = null;
  await expect
    .poll(async () => {
      value = await select.evaluate((element, wanted) => {
        const options = [...(element as HTMLSelectElement).options];
        return options.find((o) => o.textContent!.trim().startsWith(wanted))?.value ?? null;
      }, text);
      return value;
    })
    .not.toBeNull();
  await select.selectOption(value!);
}

test('a manager sets the reminder and a text of the location’s own, then goes back to the standard text', async ({
  page,
}) => {
  await signedIn(page, env.people.manager);
  await page.goto(`/l/${UTRECHT}/settings/emails`);
  await expect(page.getByRole('heading', { name: 'E-mails', level: 1 })).toBeVisible();
  // FEAT-024 P9: the prototype's list and docked editor; every change saves on its own (DR-161 b).
  await page.getByRole('button', { name: /^Bevestiging$/ }).click();
  await expect(page.getByRole('switch', { name: 'Sms aan gasten' })).toHaveAttribute('aria-checked', 'false');
  await page.getByRole('button', { name: /^Herinnering$/ }).click();
  const threshold = page.waitForResponse((r) => r.url().endsWith('/settings') && r.request().method() === 'PUT');
  await page.getByRole('button', { name: '3 dagen' }).click();
  expect((await threshold).ok()).toBe(true);
  await expect(page.getByRole('button', { name: '3 dagen' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: /^Bevestiging$/ }).click();

  const text = page.locator('.tpledit');
  await expect(text.locator('.spread .pill')).toHaveText('Standaardtekst');
  await text.getByLabel('Onderwerp').fill('Tot snel bij {restaurant}');
  await expect(page.getByRole('region', { name: 'Voorbeeld' })).toContainText('Tot snel bij');
  await text.getByLabel('Tekst').focus();
  await saved(page, 'Tekst opgeslagen');
  await expect(text.locator('.spread .pill')).toHaveText('Eigen tekst');
  await page.reload();
  await page.getByRole('button', { name: /^Bevestiging$/ }).click();
  await expect(page.locator('.tpledit').getByLabel('Onderwerp')).toHaveValue('Tot snel bij {restaurant}');
  await page.locator('.tpledit').getByRole('button', { name: 'Eigen tekst verwijderen' }).click();
  await saved(page, 'Tekst teruggezet');
  await expect(page.locator('.tpledit .spread .pill')).toHaveText('Standaardtekst');
});

test('a booking with an e-mail address queues its confirmation and plans its reminder; the log is in Management (DR-202)', async ({
  browser,
}) => {
  const page = await browser.newPage();
  await signedIn(page, env.people.manager);
  await page.goto(`/l/${UTRECHT}/reservations?date=${DATE}`);
  await page.getByRole('button', { name: 'Reservering', exact: true }).first().click();
  // FEAT-023: the full editor is behind "E-mail en arrangement" → "Open all options" in the quick panel.
  await page
    .locator('.qp')
    .getByRole('button', { name: /^(E-mail en arrangement|Email and type)/ })
    .click();
  await page.getByRole('button', { name: /^(Alle opties openen|Open all options)$/ }).click();
  await expect(editor(page).getByRole('heading', { name: 'Nieuwe reservering' })).toBeVisible();
  await choose(editor(page).getByLabel(/^Tijd/), '21:30');
  await editor(page).getByLabel(/^Naam/).fill('E2E Bericht');
  // FEAT-024 P5: the contact details are on the Guest tab (prototype).
  await editor(page).getByRole('tab', { name: 'Gast' }).click();
  await editor(page).getByLabel('E-mail').fill('bericht@example.nl');
  await editor(page).getByRole('button', { name: 'Opslaan als reservering' }).click();
  await expect(page.getByText('Reservering opgeslagen.')).toBeVisible();

  await openAdvanced(page);
  await editor(page).getByRole('tab', { name: 'Berichten' }).click();
  const messages = editor(page).locator('.msglog');
  await expect(messages.getByRole('row').filter({ hasText: 'Bevestiging' })).toContainText('In de wachtrij');
  await expect(messages.getByRole('row').filter({ hasText: 'Bevestiging' })).toContainText('b***@e***.nl');
  // Booked seven days ahead, with the three-day threshold set above: the reminder waits until 24 hours before.
  await expect(messages.getByRole('row').filter({ hasText: 'Herinnering' })).toContainText('Gepland voor');
  await page.goto(`/l/${UTRECHT}/settings/messages`);
  await expect(page.getByRole('heading', { name: 'Berichtenlog', level: 1 })).toBeVisible();
  await expect(page.locator('.msglog').getByRole('row').filter({ hasText: 'E2E Bericht' }).first()).toBeVisible();
  await expect(page.locator('.msglog')).not.toContainText('bericht@example.nl');
  await page.close();

  const floor = await browser.newPage();
  await signedIn(floor, env.people.floorStaff);
  await floor.goto(`/l/${UTRECHT}/settings/messages`);
  await expect(floor.getByRole('heading', { name: /niet gevonden/i })).toBeVisible();
  await floor.goto(`/l/${UTRECHT}/settings/emails`);
  await expect(floor.getByRole('heading', { name: /niet gevonden/i })).toBeVisible();
  await floor.close();
});
