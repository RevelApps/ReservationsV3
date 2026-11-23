import { expect, type Page } from '@playwright/test';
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
      loginCode = /\b\d{6}\b/.exec(decoded(mailsTo(address.email).at(-1)!))![0];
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
