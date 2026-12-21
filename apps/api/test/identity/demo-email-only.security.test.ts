import type { INestApplication } from '@nestjs/common';
import { SESSION_COOKIE } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Browser, createStaff, errorOf, PASSWORD } from '../support/auth-client';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Demo switch DR-195: DEMO_EMAIL_ONLY_SIGN_IN=on signs an active, verified account in by address alone and skips
// step-up; off (the default) the route does not exist and step-up is asked as before.
let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
const clock = new FakeClock();
beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, identity: 'session', clock });
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);
beforeEach(() => clock.advance(16 * 60_000));
afterEach(() => {
  delete process.env.DEMO_EMAIL_ONLY_SIGN_IN;
});
afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

const signIn = (browser: Browser, email: string) =>
  browser.send('post', '/auth/email-only/sign-in', { email, remember: false });

describe('demo e-mail-only sign-in (DR-195)', () => {
  it('does not exist while the switch is off, and step-up is still asked', async () => {
    const user = await createStaff(app);
    const browser = new Browser(app);
    const refused = await signIn(browser, user.email);
    expect(refused.status).toBe(404);
    expect(browser.cookies.has(SESSION_COOKIE)).toBe(false);
    process.env.DEMO_EMAIL_ONLY_SIGN_IN = 'yes';
    expect((await signIn(browser, user.email)).status).toBe(404);
    const config = await browser.send('get', '/client-config');
    expect(config.body.demoEmailOnlySignIn).toBe(false);

    delete process.env.DEMO_EMAIL_ONLY_SIGN_IN;
    await browser.login(user.email, PASSWORD);
    const change = await browser.send('put', '/auth/password', { newPassword: 'changed and long enough 1' });
    expect(errorOf(change).code).toBe('STEP_UP_REQUIRED');
  });

  it('signs an active, verified account in by address alone, audited, and asks no step-up', async () => {
    process.env.DEMO_EMAIL_ONLY_SIGN_IN = 'on';
    const user = await createStaff(app);
    const browser = new Browser(app);
    expect((await browser.send('get', '/client-config')).body.demoEmailOnlySignIn).toBe(true);
    const res = await signIn(browser, user.email.toUpperCase());
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(browser.cookies.has(SESSION_COOKIE)).toBe(true);
    const me = await browser.send('get', '/me');
    expect(me.status).toBe(200);
    expect(me.body.user.id).toBe(user.id);
    const { rows } = await owner.query(
      "SELECT after_json FROM platform_audit_event WHERE action = 'auth.login' AND actor_id = $1",
      [user.id],
    );
    expect(rows.map((r) => r.after_json)).toEqual([{ method: 'email_only_demo' }]);

    const change = await browser.send('put', '/auth/password', { newPassword: 'changed and long enough 1' });
    expect(change.status, JSON.stringify(change.body)).toBe(200);
  });

  it('refuses unknown, unverified and disabled addresses with one answer', async () => {
    process.env.DEMO_EMAIL_ONLY_SIGN_IN = 'on';
    const unverified = await createStaff(app, { verified: false });
    const disabled = await createStaff(app);
    await owner.query("UPDATE user_ SET status = 'disabled' WHERE id = $1", [disabled.id]);
    for (const email of ['nobody@test.invalid', unverified.email, disabled.email]) {
      const browser = new Browser(app);
      const res = await signIn(browser, email);
      expect(res.status, email).toBe(401);
      expect(errorOf(res).code).toBe('CODE_INVALID');
      expect(browser.cookies.has(SESSION_COOKIE)).toBe(false);
    }
  });
});
