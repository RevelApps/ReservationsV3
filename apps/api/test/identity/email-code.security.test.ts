import type { INestApplication } from '@nestjs/common';
import { createDatabase, EmailDelivery, type MailMessage } from '@guestit/backend';
import { EmailCodeChallenge, SESSION_COOKIE } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Browser, createStaff, errorOf } from '../support/auth-client';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let deliveryDb: ReturnType<typeof createDatabase>;
const clock = new FakeClock();
const logs: string[] = [];
const mail: MailMessage[] = [];
let delivery: EmailDelivery;
beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, identity: 'session', clock, logs });
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  deliveryDb = createDatabase(tdb.appUrl);
  delivery = new EmailDelivery(
    deliveryDb,
    {
      send: async (message) => {
        mail.push(message);
      },
    },
    { appBaseUrl: 'https://book.test.invalid', now: () => clock.now() },
  );
}, 180_000);
beforeEach(() => clock.advance(16 * 60_000));
afterAll(async () => {
  await owner?.end();
  await deliveryDb?.destroy();
  await app?.close();
  await tdb?.stop();
});

async function challenge(browser: Browser, email: string, remember = false) {
  const res = await browser.send('post', '/auth/email-code/request', { email, remember });
  expect(res.status, JSON.stringify(res.body)).toBe(202);
  return EmailCodeChallenge.parse(res.body);
}
async function deliveredCode(challengeId: string) {
  const { rows } = await owner.query('SELECT id FROM email_outbox WHERE challenge_id = $1', [challengeId]);
  expect(rows).toHaveLength(1);
  expect(await delivery.deliver(rows[0].id)).toBe('sent');
  const loginCode = /\b\d{6}\b/.exec(mail.at(-1)!.text)![0];
  expect(await delivery.deliver(rows[0].id)).toBe('already_done');
  return loginCode;
}
async function signIn(remember = false) {
  const user = await createStaff(app);
  const browser = new Browser(app);
  const requested = await challenge(browser, user.email, remember);
  const loginCode = await deliveredCode(requested.challengeId);
  const response = await browser.send('post', '/auth/email-code/verify', {
    challengeId: requested.challengeId,
    loginCode,
  });
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return { browser, response, user, loginCode };
}

describe('passwordless identity with real PostgreSQL and worker delivery', () => {
  it('returns the same public shape for known, unknown, disabled and unverified addresses; never returns a code', async () => {
    const active = await createStaff(app);
    const unverified = await createStaff(app, { verified: false });
    const disabled = await createStaff(app);
    await owner.query("UPDATE user_ SET status = 'disabled' WHERE id = $1", [disabled.id]);
    for (const email of [active.email, unverified.email, disabled.email, 'unknown@test.invalid']) {
      const value = await challenge(new Browser(app), email);
      expect(Object.keys(value).sort()).toEqual(['challengeId', 'expiresAt', 'resendAt']);
      const { rows } = await owner.query('SELECT id FROM email_outbox WHERE challenge_id = $1', [value.challengeId]);
      expect(rows).toHaveLength(email === active.email ? 1 : 0);
    }
  });
  it('requires the requesting browser and permits exactly one concurrent consumption', async () => {
    const user = await createStaff(app);
    const browser = new Browser(app);
    const { challengeId } = await challenge(browser, user.email);
    const loginCode = await deliveredCode(challengeId);
    expect((await new Browser(app).send('post', '/auth/email-code/verify', { challengeId, loginCode })).status).toBe(
      401,
    );
    const copy = new Browser(app);
    for (const [name, value] of browser.cookies) copy.cookies.set(name, value);
    const results = await Promise.all([
      browser.send('post', '/auth/email-code/verify', { challengeId, loginCode }),
      copy.send('post', '/auth/email-code/verify', { challengeId, loginCode }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
    expect((await owner.query('SELECT count(*)::int AS n FROM session WHERE user_id = $1', [user.id])).rows[0].n).toBe(
      1,
    );
    expect(logs.join('\n')).not.toContain(loginCode);
    const row = (await owner.query('SELECT * FROM email_code_challenge WHERE id = $1', [challengeId])).rows[0];
    expect(row.code_hash).toMatch(/^\$argon2id\$/);
    expect(row.consumed_at).not.toBeNull();
    expect(JSON.stringify(row)).not.toContain(`"${loginCode}"`);
  });
  it('commits failed attempts and refuses the correct code after five guesses', async () => {
    const user = await createStaff(app);
    const browser = new Browser(app);
    const { challengeId } = await challenge(browser, user.email);
    const loginCode = await deliveredCode(challengeId);
    const wrong = loginCode === '000000' ? '111111' : '000000';
    for (let n = 0; n < 5; n++)
      expect((await browser.send('post', '/auth/email-code/verify', { challengeId, loginCode: wrong })).status).toBe(
        401,
      );
    expect(errorOf(await browser.send('post', '/auth/email-code/verify', { challengeId, loginCode })).code).toBe(
      'CODE_INVALID',
    );
    expect(
      (await owner.query('SELECT attempts FROM email_code_challenge WHERE id = $1', [challengeId])).rows[0].attempts,
    ).toBe(5);
  });
  it('rejects expired codes and accounts disabled after delivery', async () => {
    const user = await createStaff(app);
    const browser = new Browser(app);
    const { challengeId } = await challenge(browser, user.email);
    const loginCode = await deliveredCode(challengeId);
    await owner.query("UPDATE user_ SET status = 'disabled' WHERE id = $1", [user.id]);
    expect((await browser.send('post', '/auth/email-code/verify', { challengeId, loginCode })).status).toBe(401);
    await owner.query("UPDATE user_ SET status = 'active' WHERE id = $1", [user.id]);
    clock.advance(10 * 60_000);
    expect((await browser.send('post', '/auth/email-code/verify', { challengeId, loginCode })).status).toBe(401);
  });
  it('uses browser-session cookies and a 12-hour server maximum without remember', async () => {
    const { browser, response } = await signIn();
    const sessionCookie = (response.headers['set-cookie'] as unknown as string[]).find((v) =>
      v.startsWith(SESSION_COOKIE),
    )!;
    expect(sessionCookie).toContain('HttpOnly');
    expect(sessionCookie).toContain('Secure');
    expect(sessionCookie).not.toContain('Expires=');
    expect(Date.parse(response.body.session.absoluteExpiresAt) - clock.now().getTime()).toBe(12 * 3_600_000);
    clock.advance(12 * 3_600_000);
    expect((await browser.send('get', '/me')).status).toBe(401);
  });
  it('caps remembered sessions at seven days; email step-up rotates, preserves expiry and enforces CSRF', async () => {
    const { browser, response } = await signIn(true);
    const before = browser.cookies.get(SESSION_COOKIE);
    expect(Date.parse(response.body.session.absoluteExpiresAt) - clock.now().getTime()).toBe(7 * 86_400_000);
    clock.advance(2 * 60_000);
    expect((await browser.send('post', '/auth/step-up/email-code/request', undefined, { csrf: null })).status).toBe(
      403,
    );
    const req = await browser.send('post', '/auth/step-up/email-code/request');
    expect(req.status).toBe(202);
    const { challengeId } = EmailCodeChallenge.parse(req.body);
    const loginCode = await deliveredCode(challengeId);
    expect((await browser.send('post', '/auth/email-code/verify', { challengeId, loginCode })).status).toBe(401);
    const stepped = await browser.send('post', '/auth/step-up/email-code/verify', { challengeId, loginCode });
    expect(stepped.status, JSON.stringify(stepped.body)).toBe(200);
    expect(stepped.body.session.absoluteExpiresAt).toBe(response.body.session.absoluteExpiresAt);
    expect(stepped.body.session.stepUpUntil).not.toBeNull();
    expect(browser.cookies.get(SESSION_COOKIE)).not.toBe(before);
    expect(
      (stepped.headers['set-cookie'] as unknown as string[]).some(
        (v) => v.startsWith(SESSION_COOKIE) && v.includes('Expires='),
      ),
    ).toBe(true);
    expect((await browser.send('put', '/auth/pin', { pin: '482915' })).status).toBe(204);
    clock.advance(7 * 86_400_000);
    expect((await browser.send('get', '/me')).status).toBe(401);
  });
  it('limits address resends without disclosing the limit and enforces the IP request cap', async () => {
    const user = await createStaff(app);
    const browser = new Browser(app);
    await challenge(browser, user.email);
    await challenge(browser, user.email);
    expect(
      (
        await owner.query(
          "SELECT count(*)::int AS n FROM email_outbox WHERE user_id = $1 AND template = 'login_code'",
          [user.id],
        )
      ).rows[0].n,
    ).toBe(1);
    for (let i = 2; i < 20; i++) await challenge(browser, `unknown-${i}@test.invalid`);
    expect(
      (await browser.send('post', '/auth/email-code/request', { email: user.email, remember: false })).status,
    ).toBe(429);
  });
});
