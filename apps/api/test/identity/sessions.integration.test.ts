import type { INestApplication } from '@nestjs/common';
import { Me, SessionList, SessionResponse, SESSION_COOKIE } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuthService } from '../../src/modules/identity/auth.service';
import { LinkTokens } from '../../src/modules/identity/link-tokens';
import { UserService } from '../../src/modules/identity/user.service';
import { DEMO_STAFF, seedDemoStaff } from '../../src/seed/demo-staff';
import { Browser, createStaff, errorOf, PASSWORD } from '../support/auth-client';
import { FakeClock, startTestApp } from '../support/test-app';
import { appClient, startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B05 against a real database, with a controlled clock:
// acceptance 3 (7 days idle, 30 days absolute, sign-out kills the session
// server-side), acceptance 6 (reset link once, 30 minutes, revokes every
// session), rotation, listing and revoking sessions, password change, email
// verification.

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

let tdb: TestDatabase;
let app: INestApplication;
let db: Client;
const clock = new FakeClock();

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: {}, identity: 'session', clock });
  db = await appClient(tdb);
}, 180_000);

afterAll(async () => {
  await db?.end();
  await app?.close();
  await tdb?.stop();
});

async function signedIn(): Promise<{ browser: Browser; user: { id: string; email: string } }> {
  const user = await createStaff(app);
  const browser = new Browser(app);
  const res = await browser.login(user.email, PASSWORD);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return { browser, user };
}

describe('sign-in and the session cookie', () => {
  it('opens a server-side session: HttpOnly Secure SameSite=Lax cookie, CSRF token, /me', async () => {
    const user = await createStaff(app, { name: 'Anna de Vries' });
    const browser = new Browser(app);
    const res = await browser.login(user.email, PASSWORD);
    expect(res.status).toBe(200);
    const body = SessionResponse.parse(res.body);
    expect(body.session).toMatchObject({ authMethod: 'password', stepUpUntil: null, trustedDeviceId: null });
    const cookies = (res.headers['set-cookie'] as unknown as string[]).join('\n');
    // __Host- cookies: Secure, Path=/, no Domain (the browser refuses them otherwise).
    expect(cookies).toMatch(/__Host-guestit_session=[A-Za-z0-9_-]{43}; .*HttpOnly/);
    expect(cookies).toMatch(/__Host-guestit_session=.*Path=\/;.*Secure/);
    expect(cookies).toMatch(/__Host-guestit_session=.*SameSite=Lax/);
    expect(cookies).not.toMatch(/Domain=/i);
    expect(cookies).toMatch(/__Host-guestit_csrf=/);
    expect(cookies).not.toMatch(/__Host-guestit_csrf=[^\n]*HttpOnly/);

    const me = Me.parse((await browser.send('get', '/me')).body);
    expect(me.user).toEqual({ id: user.id, email: user.email, name: 'Anna de Vries', locale: 'nl' });
    expect(me.session.id).toBe(body.session.id);
  });

  it('the email is matched without regard to case', async () => {
    const user = await createStaff(app);
    expect((await new Browser(app).login(user.email.toUpperCase(), PASSWORD)).status).toBe(200);
  });

  it('stores only hashes: the cookie value and CSRF token are nowhere in the database', async () => {
    const { browser } = await signedIn();
    const token = browser.cookies.get(SESSION_COOKIE)!;
    const { rows } = await db.query<{ hit: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM session s WHERE s::text LIKE '%' || $1 || '%' OR s::text LIKE '%' || $2 || '%') AS hit`,
      [token, browser.csrf],
    );
    expect(rows[0]!.hit).toBe(false);
  });
});

describe('session lifetime (acceptance 3; decision B2)', () => {
  it('expires after 7 days without use', async () => {
    const { browser } = await signedIn();
    clock.advance(7 * DAY - MINUTE);
    expect((await browser.send('get', '/me')).status).toBe(200);
    // That use moved the idle expiry: 7 more days from now.
    clock.advance(7 * DAY - MINUTE);
    expect((await browser.send('get', '/me')).status).toBe(200);
    clock.advance(7 * DAY);
    const res = await browser.send('get', '/me');
    expect(res.status).toBe(401);
    expect(errorOf(res).code).toBe('UNAUTHENTICATED');
  });

  it('ends after 30 days at most, however often it is used', async () => {
    const { browser } = await signedIn();
    for (let day = 3; day <= 27; day += 3) {
      clock.advance(3 * DAY);
      expect((await browser.send('get', '/me')).status, `day ${day}`).toBe(200);
    }
    clock.advance(3 * DAY - MINUTE);
    expect((await browser.send('get', '/me')).status, 'one minute before day 30').toBe(200);
    clock.advance(MINUTE);
    expect((await browser.send('get', '/me')).status).toBe(401);
  });

  it('signing out makes the session unusable server-side, even with a copy of the cookie', async () => {
    const { browser } = await signedIn();
    const stolen = new Browser(app);
    for (const [name, value] of browser.cookies) stolen.cookies.set(name, value);
    stolen.csrf = browser.csrf;

    const out = await browser.send('post', '/auth/logout');
    expect(out.status).toBe(204);
    expect((out.headers['set-cookie'] as unknown as string[]).join()).toMatch(/__Host-guestit_session=;/);
    expect((await stolen.send('get', '/me')).status).toBe(401);
    expect((await stolen.send('post', '/auth/logout')).status).toBe(401);
  });

  it('a disabled user’s sessions stop working at once', async () => {
    const { browser, user } = await signedIn();
    await db.query(`UPDATE user_ SET status = 'disabled' WHERE id = $1`, [user.id]);
    expect((await browser.send('get', '/me')).status).toBe(401);
  });
});

describe('rotation, listing and revocation (AUTH-002, AUTH-003)', () => {
  it('step-up rotates the identifier and the CSRF token; the old cookie dies', async () => {
    const { browser } = await signedIn();
    const before = { cookie: browser.cookies.get(SESSION_COOKIE)!, csrf: browser.csrf! };
    const res = await browser.send('post', '/auth/step-up', { password: PASSWORD });
    expect(res.status).toBe(200);
    expect(browser.cookies.get(SESSION_COOKIE)).not.toBe(before.cookie);
    expect(browser.csrf).not.toBe(before.csrf);
    expect(SessionResponse.parse(res.body).session.stepUpUntil).toBe(
      new Date(clock.now().getTime() + 10 * MINUTE).toISOString(),
    );

    const old = new Browser(app);
    old.cookies.set(SESSION_COOKIE, before.cookie);
    expect((await old.send('get', '/me')).status).toBe(401);
    expect((await browser.send('get', '/me')).status).toBe(200);
  });

  it('rotation never extends the 30-day limit', async () => {
    const { browser } = await signedIn();
    const first = Me.parse((await browser.send('get', '/me')).body).session.absoluteExpiresAt;
    clock.advance(DAY);
    await browser.send('post', '/auth/step-up', { password: PASSWORD });
    expect(Me.parse((await browser.send('get', '/me')).body).session.absoluteExpiresAt).toBe(first);
  });

  it('lists the user’s own sessions and revokes one, or all others', async () => {
    const user = await createStaff(app);
    const [a, b, c] = [new Browser(app), new Browser(app), new Browser(app)];
    for (const x of [a, b, c]) expect((await x.login(user.email, PASSWORD)).status).toBe(200);
    const list = SessionList.parse((await a.send('get', '/auth/sessions')).body).items;
    expect(list).toHaveLength(3);
    expect(list.filter((s) => s.current)).toHaveLength(1);

    const bId = Me.parse((await b.send('get', '/me')).body).session.id;
    expect((await a.send('delete', `/auth/sessions/${bId}`)).status).toBe(204);
    expect((await b.send('get', '/me')).status).toBe(401);

    expect((await a.send('delete', '/auth/sessions')).status).toBe(204);
    expect((await c.send('get', '/me')).status).toBe(401);
    expect((await a.send('get', '/me')).status).toBe(200);
  });

  it('another user’s session is unknown: 404, and it keeps working', async () => {
    const { browser: mine } = await signedIn();
    const { browser: theirs } = await signedIn();
    const theirId = Me.parse((await theirs.send('get', '/me')).body).session.id;
    const res = await mine.send('delete', `/auth/sessions/${theirId}`);
    expect(res.status).toBe(404);
    expect((await mine.send('delete', '/auth/sessions/not-a-uuid')).status).toBe(404);
    expect((await theirs.send('get', '/me')).status).toBe(200);
  });
});

describe('password reset (acceptance 6; AUTH-007)', () => {
  const NEW_PASSWORD = 'a fresh and long one 2026';

  it('works once, within 30 minutes, and revokes every session of the user', async () => {
    const user = await createStaff(app);
    const [one, two] = [new Browser(app), new Browser(app)];
    await one.login(user.email, PASSWORD);
    await two.login(user.email, PASSWORD);

    const token = await app.get(AuthService).issuePasswordResetToken(user.id);
    const anonymous = new Browser(app);
    expect((await anonymous.send('post', '/auth/password/reset', { token, newPassword: NEW_PASSWORD })).status).toBe(
      204,
    );
    for (const b of [one, two]) expect((await b.send('get', '/me')).status).toBe(401);

    const again = await anonymous.send('post', '/auth/password/reset', {
      token,
      newPassword: 'and another long one 99',
    });
    expect(again.status).toBe(400);
    expect(errorOf(again).code).toBe('TOKEN_INVALID');
    expect((await new Browser(app).login(user.email, PASSWORD)).status).toBe(401);
    expect((await new Browser(app).login(user.email, NEW_PASSWORD)).status).toBe(200);
  });

  it('expires after 30 minutes', async () => {
    const user = await createStaff(app);
    const token = await app.get(AuthService).issuePasswordResetToken(user.id);
    clock.advance(30 * MINUTE);
    const res = await new Browser(app).send('post', '/auth/password/reset', { token, newPassword: NEW_PASSWORD });
    expect(res.status).toBe(400);
    expect(errorOf(res).code).toBe('TOKEN_INVALID');
  });

  it('a password that fails the policy leaves the link usable', async () => {
    const user = await createStaff(app);
    const token = await app.get(AuthService).issuePasswordResetToken(user.id);
    const weak = await new Browser(app).send('post', '/auth/password/reset', { token, newPassword: 'password1234' });
    expect(weak.status).toBe(422);
    expect(errorOf(weak)).toMatchObject({
      code: 'PASSWORD_POLICY',
      details: [{ field: 'newPassword', code: 'common' }],
    });
    const local = user.email.split('@')[0]!;
    const withEmail = await new Browser(app).send('post', '/auth/password/reset', {
      token,
      newPassword: `${local}-is-my-password`,
    });
    expect(errorOf(withEmail).details).toEqual([{ field: 'newPassword', code: 'contains_email' }]);
    expect(
      (await new Browser(app).send('post', '/auth/password/reset', { token, newPassword: NEW_PASSWORD })).status,
    ).toBe(204);
  });

  it('forgot-password queues one email for a known address and answers the same for an unknown one', async () => {
    const user = await createStaff(app);
    const known = await new Browser(app).send('post', '/auth/password/forgot', { email: user.email });
    const unknown = await new Browser(app).send('post', '/auth/password/forgot', { email: 'nobody@test.invalid' });
    expect([known.status, unknown.status]).toEqual([202, 202]);
    expect(known.text).toBe(unknown.text);
    // The outbox is insert-only for the application role: read it as the migration role.
    const owner = new Client({ connectionString: tdb.migrationUrl });
    await owner.connect();
    const { rows } = await owner.query(`SELECT template, locale FROM email_outbox WHERE user_id = $1`, [user.id]);
    await owner.end();
    expect(rows).toEqual([{ template: 'password_reset', locale: 'nl' }]);
  });

  it('a link of another purpose is not a reset link', async () => {
    const user = await createStaff(app);
    const token = await app.get(LinkTokens).issue(user.id, 'email_verification', 60 * MINUTE, clock.now());
    expect(
      (await new Browser(app).send('post', '/auth/password/reset', { token, newPassword: NEW_PASSWORD })).status,
    ).toBe(400);
  });
});

describe('password change and email verification', () => {
  it('a password change needs step-up, revokes every session and opens a new one', async () => {
    const user = await createStaff(app);
    const [main, other] = [new Browser(app), new Browser(app)];
    await main.login(user.email, PASSWORD);
    await other.login(user.email, PASSWORD);
    const refused = await main.send('put', '/auth/password', { newPassword: 'changed and long enough 1' });
    expect(errorOf(refused).code).toBe('STEP_UP_REQUIRED');

    await main.send('post', '/auth/step-up', { password: PASSWORD });
    const res = await main.send('put', '/auth/password', { newPassword: 'changed and long enough 1' });
    expect(res.status).toBe(200);
    expect((await other.send('get', '/me')).status).toBe(401);
    expect((await main.send('get', '/me')).status).toBe(200);
    expect((await new Browser(app).login(user.email, 'changed and long enough 1')).status).toBe(200);
  });

  it('an unverified address cannot sign in until its link is used, once', async () => {
    const user = await createStaff(app, { verified: false });
    const before = await new Browser(app).login(user.email, PASSWORD);
    expect(errorOf(before).code).toBe('INVALID_CREDENTIALS');
    const token = await app.get(LinkTokens).issue(user.id, 'email_verification', 60 * MINUTE, clock.now());
    expect((await new Browser(app).send('post', '/auth/email/verify', { token })).status).toBe(204);
    expect((await new Browser(app).send('post', '/auth/email/verify', { token })).status).toBe(400);
    expect((await new Browser(app).login(user.email, PASSWORD)).status).toBe(200);
  });
});

describe('demo staff seed (DR-41)', () => {
  it('creates a verified staff user with a one-time generated password; a second run changes nothing', async () => {
    const users = app.get(UserService);
    const first = await seedDemoStaff(users);
    expect(first.result).toBe('created');
    const password = (first as { password: string }).password;
    expect(password.length).toBeGreaterThanOrEqual(24);
    expect((await new Browser(app).login(DEMO_STAFF.email, password)).status).toBe(200);
    expect(await seedDemoStaff(users)).toEqual({ result: 'already present' });
    expect((await new Browser(app).login(DEMO_STAFF.email, password)).status).toBe(200);
  });

  it('users are only created through the user service, which applies the password policy', async () => {
    await expect(
      app
        .get(UserService)
        .create({ email: 'weak@test.invalid', name: 'Weak', password: 'password1234', emailVerified: true }),
    ).rejects.toThrow(/password policy: common/);
  });
});
