import { expect, type Locator, type Page } from '@playwright/test';
import type { Person } from './environment';
import { mailsTo, readEnvironment, SMTP_PORT, WEB_BASE_URL } from './environment';
import { decoded } from './mail';
import { createDatabase, EmailDelivery, smtpTransport } from '@guestit/backend';
import type { EmailCodeChallenge } from '@guestit/contracts';

/** Drive exactly the worker's email delivery through the real local SMTP catcher. */
export async function deliverSignInCode(challenge: EmailCodeChallenge) {
  const db = createDatabase(readEnvironment().appUrl);
  let loginCode = '';
  const transport = smtpTransport(`smtp://127.0.0.1:${SMTP_PORT}`, 'book@e2e.invalid');
  try {
    const row = await db
      .selectFrom('email_outbox')
      .select('id')
      .where('challenge_id', '=', challenge.challengeId)
      .executeTakeFirstOrThrow();
    const delivery = new EmailDelivery(
      db,
      {
        send: async (message) => {
          loginCode = /\b\d{6}\b/.exec(message.text)![0];
          return transport.send(message);
        },
      },
      { appBaseUrl: WEB_BASE_URL, now: () => new Date() },
    );
    const outcome = await delivery.deliver(row.id);
    if (outcome === 'already_done') {
      const address = await db
        .selectFrom('email_code_challenge')
        .innerJoin('user_', 'user_.id', 'email_code_challenge.user_id')
        .select('user_.email')
        .where('email_code_challenge.id', '=', challenge.challengeId)
        .executeTakeFirstOrThrow();
      loginCode = /^(\d{6})\s*$/m.exec(decoded(mailsTo(address.email).at(-1)!))![1]!;
    } else expect(outcome).toBe('sent');
    return loginCode;
  } finally {
    await db.destroy();
  }
}

export async function signInWithCode(page: Page, email: string) {
  await page.goto('/login');
  await page.getByRole('button', { name: /Inloggen Je hebt/ }).click();
  await page.getByLabel('E-mailadres').fill(email);
  const requested = page.waitForResponse((r) => r.url().endsWith('/auth/email-code/request'));
  await page.getByRole('button', { name: 'Doorgaan met e-mail' }).click();
  const code = await deliverSignInCode(await (await requested).json());
  await page.getByLabel('Code van 6 cijfers').fill(code);
  await page.getByRole('button', { name: 'Inloggen met code' }).click();
}

export async function signIn(page: Page, person: Person) {
  // Business-flow fixtures use the retained legacy API. Passwordless UI/mail
  // coverage lives in staff.e2e.ts, without relaxing production code limits.
  const response = await page.request.post('/api/auth/login', {
    data: { email: person.email, password: person.password },
  });
  expect(response.status()).toBe(200);
  await page.goto('/');
}

export async function signOut(page: Page) {
  await page.getByRole('button', { name: 'Gebruikersmenu' }).click();
  await page.getByRole('menuitem', { name: 'Uitloggen' }).click();
  await expect(page.getByText('Je bent uitgelogd.')).toBeVisible();
}

const LANGUAGE_CODES: Record<string, string> = { Nederlands: 'nl', English: 'en', Deutsch: 'de', Français: 'fr' };

/** Whether the page is shown in this language (the document language follows the choice). */
export async function inLanguage(page: Page, name: string): Promise<boolean> {
  // index.html starts as `lang="nl"` and the app applies a signed-in user's language after its first
  // render; a guest page shows its choice at once.
  await page
    .locator('button.g1s-account, button.cms-who, button.cms-avatar, button.av, button[lang]:has(.lang-short)')
    .first()
    .waitFor();
  if (await page.locator('button.g1s-account, button.cms-who, button.cms-avatar, button.av').count()) {
    const me = await page.request.get('/api/me');
    if (me.ok()) {
      const locale = ((await me.json()) as { user: { locale: string } }).user.locale;
      // Give the app the moment it needs to show the stored language; a screen switched without
      // saving (a refused save) keeps its own, and then the screen decides.
      await expect(page.locator('html'))
        .toHaveAttribute('lang', locale, { timeout: 3000 })
        .catch(() => {});
    }
  }
  return (await page.locator('html').getAttribute('lang')) === LANGUAGE_CODES[name];
}

/**
 * Chooses a language by its name in its own language. The guest pages and
 * sign-in show the four as buttons; the staff screens keep them in the user
 * menu (FEAT-019 item 1). Nothing happens when the page already uses it.
 */
export async function chooseLanguage(page: Page, name: string): Promise<void> {
  if (await inLanguage(page, name)) return;
  // The language switch of a guest or sign-in page (its buttons hold the language code), unlike
  // other buttons with a language name, such as a location's default language in the settings.
  const button = page.locator(`button[lang="${LANGUAGE_CODES[name]}"]:has(.lang-short)`).first();
  if (await button.isVisible().catch(() => false)) {
    await button.click();
  } else {
    await page.locator('button.g1s-account, button.cms-who, button.cms-avatar, button.av').first().click();
    await page.getByRole('menuitemradio', { name, exact: true }).click();
  }
  await expect(page.locator('html')).toHaveAttribute('lang', LANGUAGE_CODES[name]!);
}

/** OS-002: opens a main group of the guestit. one menu (a popover in the compact panel, the tree when wide) and
 *  returns the group, so a spec finds a destination the way a person does. */
export async function openMenuGroup(page: Page, name: string): Promise<Locator> {
  const button = page.locator('nav').getByRole('button', { name, exact: true }).first();
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
  const group = page.getByRole('group', { name, exact: true });
  await expect(group).toBeVisible();
  return group;
}

/** Opens an existing reservation in the full editor: the simple panel comes first (DR-202), "Advanced" opens the rest. */
export async function openAdvanced(page: Page): Promise<void> {
  const panel = page.locator('.simpleres');
  await panel.getByRole('button', { name: /^(Geavanceerd|Advanced)$/ }).click();
  await panel.getByRole('button', { name: /^(Alle gegevens|All details)$/ }).click();
  await expect(page.locator('.edcard .pivot')).toBeVisible();
}

/**
 * A guest's finger over the dates of the booking widget, about a week ahead (Chromium only: a real touch gesture,
 * so the page's own `click` never fires). The page needs `hasTouch`.
 */
export async function swipeDates(page: Page): Promise<void> {
  const row = page.getByRole('group', { name: 'Datum' });
  await row.scrollIntoViewIfNeeded();
  const box = (await row.boundingBox())!;
  const session = await page.context().newCDPSession(page);
  await session.send('Input.synthesizeScrollGesture', {
    x: Math.round(box.x + box.width * 0.9),
    y: Math.round(box.y + box.height / 2),
    xDistance: -Math.round(box.width * 0.8),
    speed: 900,
    gestureSourceType: 'touch',
  });
  await session.detach();
}
