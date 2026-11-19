import { createHmac, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { hash } from '@node-rs/argon2';
import { type APIRequestContext, type Browser, expect, type Page, test } from '@playwright/test';
import { signIn } from './support/actions';
import {
  MESSAGING_WEBHOOK_SECRET,
  type Person,
  readEnvironment,
  ROOT,
  sql,
  startWorker,
  stopWorker,
} from './support/environment';

// Block B36 end to end, against the real api, worker and database with the
// simulated messaging provider (SYS-001, SYS-005; registers DR-06, DR-100).
// Amersfoort has SMS switched on. A booking with a phone number sends an SMS;
// the provider's signed delivery report sets it delivered (a repeat changes
// nothing) and its segments go into the month's usage. The guest replies
// STOP: the next booking sends the e-mail but no SMS, and the message log
// says why. A report with a wrong signature is refused. A Guestit admin sees
// the month's SMS usage per restaurant in the console. Desktop and 390 px,
// Dutch and English.
//
// With E2E_SCREENSHOTS=1 the steps are also saved under
// docs/implementation/screenshots/b36/ for the product owner's sign-off.

const env = readEnvironment();
const SHOTS = process.env.E2E_SCREENSHOTS === '1';
const OUT = resolve(ROOT, 'docs/implementation/screenshots/b36');
const AMERSFOORT = env.locations.amersfoort;
const ARGON2ID = 2;
const run = Date.now().toString(36);
const PHONE = `+3162${String(Date.now() % 10_000_000).padStart(7, '0')}`;
const GUEST = `Sanne Sms ${run}`;
let platform: Person;
let worker = 0;
let restaurantName = '';

/** A date three days ahead on the Amsterdam calendar. */
const DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(
  new Date(Date.now() + 3 * 86_400_000),
);

test.beforeAll(async () => {
  platform = {
    email: `sms-${run}@e2e.invalid`,
    name: 'Pieter Platform',
    password: randomBytes(15).toString('base64url'),
  };
  const [user] = await sql<{ id: string }>(
    env.ownerUrl,
    `INSERT INTO user_ (email, name, locale, email_verified_at) VALUES ($1, $2, 'nl', now()) RETURNING id`,
    [platform.email, platform.name],
  );
  await sql(env.ownerUrl, 'INSERT INTO password_credential (user_id, password_hash) VALUES ($1, $2)', [
    user!.id,
    await hash(platform.password, { algorithm: ARGON2ID }),
  ]);
  await sql(
    env.ownerUrl,
    `INSERT INTO platform_membership (user_id, role_id, reason, granted_at)
     SELECT $1, r.id, 'e2e', now() FROM role r WHERE r.organisation_id IS NULL AND r.key = 'platform_admin'`,
    [user!.id],
  );
  await sql(env.ownerUrl, 'UPDATE location SET sms_enabled = true WHERE id = $1', [AMERSFOORT]);
  const [row] = await sql<{ name: string }>(env.ownerUrl, 'SELECT name FROM location WHERE id = $1', [AMERSFOORT]);
  restaurantName = row!.name;
  worker = startWorker(env);
  if (SHOTS) mkdirSync(OUT, { recursive: true });
});

test.afterAll(async () => {
  stopWorker(worker);
  await sql(env.ownerUrl, 'UPDATE location SET sms_enabled = false WHERE id = $1', [AMERSFOORT]);
});

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  await page.waitForLoadState('networkidle');
  await page.screenshot({ path: resolve(OUT, `${name}.png`), fullPage: true, animations: 'disabled', caret: 'hide' });
}

async function open(browser: Browser, person: Person, viewport = { width: 1280, height: 900 }, locale = 'nl-NL') {
  const page = await (await browser.newContext({ locale, viewport })).newPage();
  await signIn(page, person);
  await expect(page).not.toHaveURL(/\/login/);
  return page;
}

async function book(page: Page, time: string): Promise<string> {
  return page.evaluate(
    async ({ location, date, time, guest }) => {
      const csrf = decodeURIComponent(document.cookie.match(/__Host-guestit_csrf=([^;]+)/)?.[1] ?? '');
      const me = (await (await fetch('/api/me')).json()) as { memberships: { organisationId: string | null }[] };
      const org = me.memberships.find((m) => m.organisationId)!.organisationId!;
      const base = `/api/orgs/${org}/locations/${location}`;
      const floor = (await (await fetch(`${base}/floor?date=${date}`)).json()) as { zones: { id: string }[] };
      const res = await fetch(`${base}/reservations`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({
          date,
          time,
          partySize: 2,
          channel: 'counter',
          source: 'phone',
          seat: { type: 'zone', id: floor.zones[0]!.id },
          guest,
          language: 'nl',
        }),
      });
      if (res.status !== 201) throw new Error(`booking: ${res.status} ${await res.text()}`);
      return ((await res.json()) as { reservation: { id: string } }).reservation.id;
    },
    { location: AMERSFOORT, date: DATE, time, guest: { name: GUEST, phone: PHONE, email: `sanne-${run}@e2e.invalid` } },
  );
}

/** The confirmation SMS of a reservation once the worker has handled it. */
async function smsOf(reservationId: string, status: string) {
  await expect
    .poll(
      async () =>
        (
          await sql<{ status: string }>(
            env.ownerUrl,
            `SELECT status FROM notification WHERE reservation_id = $1 AND channel = 'sms' AND template = 'confirmation'`,
            [reservationId],
          )
        )[0]?.status,
      { timeout: 30_000 },
    )
    .toBe(status);
  const [row] = await sql<{ provider_message_id: string | null; skip_reason: string | null }>(
    env.ownerUrl,
    `SELECT provider_message_id, skip_reason FROM notification
     WHERE reservation_id = $1 AND channel = 'sms' AND template = 'confirmation'`,
    [reservationId],
  );
  return row!;
}

/** What the provider does: the raw JSON, signed with the webhook secret over `<timestamp>.<body>`. */
function report(request: APIRequestContext, event: Record<string, unknown>, secret = MESSAGING_WEBHOOK_SECRET) {
  const raw = JSON.stringify(event);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = `v1=${createHmac('sha256', secret).update(`${timestamp}.${raw}`).digest('hex')}`;
  return request.post('/api/integrations/messaging/simulated/webhook', {
    data: raw,
    headers: { 'content-type': 'application/json', 'x-guestit-timestamp': timestamp, 'x-guestit-signature': signature },
  });
}

const smsRow = (page: Page, nth = 0) =>
  page
    .getByRole('row')
    .filter({ hasText: GUEST })
    .filter({ hasText: /Bevestiging · sms|Confirmation · sms/ })
    .nth(nth);

test.describe('messaging providers (block B36)', () => {
  test('an SMS is sent and reported delivered; STOP stops the next one; the log shows both', async ({
    browser,
    request,
  }) => {
    const page = await open(browser, env.people.admin);
    const first = await book(page, '12:00');
    const sent = await smsOf(first, 'sent');
    expect(sent.provider_message_id).toMatch(/^sim-sms-/);

    // The provider's report: delivered, two segments; the same report again changes nothing.
    const delivered = {
      id: `R-${run}-1`,
      type: 'delivery',
      channel: 'sms',
      messageId: sent.provider_message_id,
      status: 'delivered',
      occurredAt: new Date().toISOString(),
      segments: 2,
    };
    const applied = await report(request, delivered);
    expect(applied.status()).toBe(200);
    expect(await applied.json()).toEqual({ eventId: delivered.id, outcome: 'applied', reason: null });
    expect(await (await report(request, delivered)).json()).toMatchObject({ outcome: 'duplicate' });
    // A wrong signature is refused.
    expect(
      (await report(request, { ...delivered, id: `R-${run}-x` }, 'another-secret-of-at-least-32-characters')).status(),
    ).toBe(401);

    await page.goto(`/l/${AMERSFOORT}/settings/messages`);
    await expect(smsRow(page)).toContainText('Afgeleverd');
    await expect(smsRow(page)).toContainText('gemeld');
    await shot(page, 'b36-01-message-log-delivered');

    // The guest replies STOP: the next booking sends the e-mail, but no SMS.
    const stop = {
      id: `I-${run}`,
      type: 'inbound',
      channel: 'sms',
      from: PHONE,
      text: 'STOP',
      occurredAt: new Date().toISOString(),
    };
    expect(await (await report(request, stop)).json()).toMatchObject({ outcome: 'applied' });
    const second = await book(page, '12:30');
    expect((await smsOf(second, 'skipped')).skip_reason).toBe('opted_out');
    await page.reload();
    await expect(page.getByRole('row').filter({ hasText: 'Gast heeft zich afgemeld voor sms' }).first()).toBeVisible();
    await shot(page, 'b36-02-message-log-opted-out');

    // 390 px.
    const phone = await open(browser, env.people.admin, { width: 390, height: 844 });
    await phone.goto(`/l/${AMERSFOORT}/settings/messages`);
    await expect(phone.getByRole('row').filter({ hasText: 'Gast heeft zich afgemeld voor sms' }).first()).toBeVisible();
    expect(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await shot(phone, 'b36-03-message-log-390');
  });

  test('a Guestit admin sees the month’s SMS usage per restaurant in the console', async ({ browser }) => {
    const page = await open(browser, platform);
    await page.goto('/admin/sms-usage');
    await expect(page.getByRole('heading', { name: 'Sms-verbruik', level: 1 })).toBeVisible();
    await expect(page.getByTestId('sms-usage-status')).toHaveText('Open');
    const table = page.getByRole('table', { name: 'Sms-verbruik' });
    const line = table.getByRole('row').filter({ hasText: restaurantName }).first();
    await expect(line).toBeVisible();
    // The segments of the report above are in this month's line.
    const segments = Number((await line.locator('td.num').nth(1).innerText()).replace(/\D/g, ''));
    expect(segments).toBeGreaterThanOrEqual(2);
    await shot(page, 'b36-04-console-sms-usage');

    const phone = await open(browser, platform, { width: 390, height: 844 });
    await phone.goto('/admin/sms-usage');
    await expect(phone.getByTestId('sms-usage-status')).toBeVisible();
    await shot(phone, 'b36-05-console-sms-usage-390');

    expect(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // English (this Guestit admin exists for this file only).
    const english = await open(browser, platform, { width: 1280, height: 900 }, 'en-GB');
    await english.goto('/admin/sms-usage');
    const button = english.getByRole('button', { name: 'English' }).first();
    if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click();
    await expect(english.getByRole('heading', { name: 'SMS usage', level: 1 })).toBeVisible();
    await expect(english.getByRole('table', { name: 'SMS usage' })).toContainText('Segments');
    await shot(english, 'b36-06-console-sms-usage-en');
  });
});
