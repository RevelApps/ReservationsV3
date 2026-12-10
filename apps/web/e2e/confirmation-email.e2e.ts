import { type Browser, expect, type Page, test } from '@playwright/test';
import { signIn } from './support/actions';
import { mailsTo, readEnvironment, sql, startWorker, stopWorker, WEB_BASE_URL } from './support/environment';
import { confirmationTo, decoded } from './support/mail';

// FEAT-022 end to end, against the real api, worker, mail catcher and
// database (register DR-147, DR-159):
// - AC-1: the e-mail logo height and the widget logo height are separate and
//   both survive a reload;
// - AC-2: a sent confirmation has both self-service buttons, whose links work;
// - item 4: the guest changes the time from the e-mail's Change button and
//   gets the change e-mail; the Cancel button brings them to the cancel button.

const env = readEnvironment();
const UTRECHT = env.locations.utrecht;
let slug = '';
let worker = 0;
const run = Date.now().toString(36);
/** A local date in Amsterdam, `days` from now; days 37–38 are used by no other spec. */
const amsterdam = (days: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(Date.now() + days * 86_400_000);

const reset = () => sql(env.ownerUrl, 'DELETE FROM widget_design WHERE location_id = $1', [UTRECHT]);

test.beforeAll(async () => {
  worker = startWorker(env);
  await reset();
  slug = (
    await sql<{ public_slug: string }>(env.ownerUrl, 'SELECT public_slug FROM location WHERE id = $1', [UTRECHT])
  )[0]!.public_slug;
});
// The other suites' booking page and e-mails go back to the default design.
test.afterAll(async () => {
  if (worker) stopWorker(worker);
  await reset();
});

async function editor(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext({ locale: 'nl-NL', viewport: { width: 1280, height: 900 } })).newPage();
  await signIn(page, env.people.manager);
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto(`/l/${UTRECHT}/settings/wed`);
  await expect(page.locator('.wde-status')).toBeVisible();
  return page;
}

const saved = (page: Page) =>
  expect(page.locator('.wde-status')).toHaveText('Concept opgeslagen · nog niet gepubliceerd', { timeout: 5000 });

test('the e-mail logo and the widget logo keep their own heights after a reload (AC-1)', async ({ browser }) => {
  const page = await editor(browser);
  await page.getByRole('tab', { name: 'Huisstijl' }).click();
  // FEAT-024 (DR-161 ao): one Logo card, for the widget or (chosen) the confirmation e-mail; the words under Texts.
  await page.getByRole('slider', { name: /^Grootte/ }).fill('50');
  await page.getByRole('button', { name: 'In de bevestigingsmail' }).click();
  await page.getByRole('slider', { name: /^Grootte/ }).fill('70');
  await page.getByRole('tab', { name: 'Teksten' }).click();
  await page.getByLabel('Kop', { exact: true }).fill('Tot snel bij ons!');
  await saved(page);
  // The preview is the server's e-mail of the saved draft.
  const mail = page.frameLocator('iframe.wde-mail');
  await expect(mail.getByRole('heading', { name: 'Tot snel bij ons!' })).toBeVisible();
  await expect(mail.getByRole('link', { name: 'Reservering wijzigen' })).toBeVisible();
  await expect(mail.getByRole('link', { name: 'Annuleren' })).toBeVisible();

  await page.reload();
  await expect(page.locator('.wde-status')).toBeVisible();
  await page.getByRole('tab', { name: 'Huisstijl' }).click();
  await expect(page.getByRole('slider', { name: /^Grootte/ })).toHaveValue('50');
  await page.getByRole('button', { name: 'In de bevestigingsmail' }).click();
  await expect(page.getByRole('slider', { name: /^Grootte/ })).toHaveValue('70');
  await page.getByRole('button', { name: 'Publiceren' }).click();
  await expect(page.locator('.wde-status')).toHaveText(/^Gepubliceerd /);
  await page.context().close();
});

test('the confirmation has Change and Cancel with working links; the guest changes the time from it (AC-2, item 4)', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const context = await browser.newContext({
    locale: 'nl-NL',
    viewport: { width: 1280, height: 900 },
    extraHTTPHeaders: { 'X-Forwarded-For': '10.38.0.1' },
  });
  const page = await context.newPage();
  const address = `wijzig-${run}@e2e.invalid`;
  await page.goto(`/book/${slug}?date=${amsterdam(37)}`);
  const times = page.getByRole('group', { name: 'Beschikbare tijden' }).getByRole('button');
  await expect(times.first()).toBeVisible();
  const booked = (await times.first().textContent())!.trim().slice(0, 5);
  await times.first().click();
  await page.getByRole('button', { name: 'Verder' }).click();
  await expect(page.getByRole('heading', { name: 'Je gegevens', level: 1 })).toBeVisible();
  await page.getByLabel('Naam', { exact: true }).fill('Wim Wijzig');
  await page.getByLabel('E-mailadres').fill(address);
  const phone = page.getByLabel('Mobiel nummer');
  if (await phone.count()) await phone.fill('06 1234 5678');
  await page.getByRole('button', { name: 'Reserveren' }).click();
  await expect(page.getByRole('heading', { name: 'Je tafel staat klaar.', level: 1 })).toBeVisible();

  // AC-2: both buttons, on this message's own link; the design's heading (published in the test above).
  const message = await confirmationTo(address);
  const change = new RegExp(`${WEB_BASE_URL}/manage/([A-Za-z0-9_-]{22})#change`).exec(message);
  expect(change, 'Change link in the confirmation').toBeTruthy();
  expect(message).toContain(`${WEB_BASE_URL}/manage/${change![1]}#cancel`);
  expect(message).toContain('>Reservering wijzigen</a>');
  expect(message).toMatch(/background:#B42318;color:#FFFFFF;[^>]*>Annuleren<\/a>/);
  expect(message).toContain('Tot snel bij ons!');

  // The Change button opens the change section of the manage page.
  await page.goto(change![0]);
  const section = page.getByRole('region', { name: 'Reservering wijzigen' });
  await expect(section).toBeFocused();
  const choices = section.getByRole('group', { name: /Nieuwe tijd op/ }).getByRole('button');
  await expect(choices.first()).toBeVisible();
  const labels = (await choices.allTextContents()).map((text) => text.trim());
  const other = labels.find((label) => label !== booked)!;
  await section.getByRole('button', { name: other, exact: true }).click();
  await section.getByRole('button', { name: 'Wijziging bevestigen' }).click();
  await expect(page.getByText(/Je reservering is gewijzigd/)).toBeVisible();
  await expect(page.getByText(new RegExp(`· ${other}$`))).toBeVisible();
  const [row] = await sql<{ start: string }>(
    env.ownerUrl,
    "SELECT to_char(start_at AT TIME ZONE time_zone, 'HH24:MI') AS start FROM reservation WHERE guest_email = $1",
    [address],
  );
  expect(row!.start).toBe(other);

  // The change e-mail follows, with the buttons again.
  await expect.poll(() => mailsTo(address).length, { timeout: 30_000 }).toBe(2);
  const changed = decoded(mailsTo(address)[1]!);
  expect(changed).toContain(other);
  expect(changed).toContain('>Reservering wijzigen</a>');

  // The Cancel button brings the guest to the cancel button, which still asks first.
  await page.goto(`${WEB_BASE_URL}/manage/${change![1]}#cancel`);
  await expect(page.getByRole('button', { name: 'Reservering annuleren' })).toBeFocused();
  await context.close();
});
