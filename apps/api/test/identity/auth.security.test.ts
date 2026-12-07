import type { INestApplication } from '@nestjs/common';
import { SessionResponse, TrustedDevice, DEVICE_COOKIE, SESSION_COOKIE } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuthService } from '../../src/modules/identity/auth.service';
import { Browser, createStaff, errorOf, PASSWORD } from '../support/auth-client';
import { FakeClock, onboardingCommand, services, startTestApp, type TestLocationMember } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B05 security tests against a real database: acceptance 1
// (enumeration), 2 (brute force and lock email), 4 (PIN only on a trusted
// device of a member location; PIN lockout), 5 (PIN session and step-up),
// 7 (CSRF), 8 (no secret in any response, log or database row), the race on
// reset-token use, and the production wiring until block B06 (DR-39).

const MINUTE = 60_000;
const PIN = '482915';

let tdb: TestDatabase;
let app: INestApplication;
let production: INestApplication;
let owner: Client;
const clock = new FakeClock();
const logs: string[] = [];
const members: TestLocationMember[] = [];
let orgA: { organisationId: string; locationId: string };
let orgB: { organisationId: string; locationId: string };
let manager: { id: string; email: string };

beforeAll(async () => {
  tdb = await startTestDatabase();
  const bootstrap = await startTestApp({ url: tdb.appUrl, memberships: {} });
  orgA = await services(bootstrap).onboarding.createOrganisation(onboardingCommand('auth-a'));
  orgB = await services(bootstrap).onboarding.createOrganisation(onboardingCommand('auth-b'));
  await bootstrap.close();
  // `members` is filled per test; the lookup reads the same array.
  app = await startTestApp({
    url: tdb.appUrl,
    identity: 'session',
    clock,
    logs,
    locationMembers: members,
    memberships: {},
  });
  manager = await createStaff(app, { name: 'Manager A' });
  await app.close();
  app = await startTestApp({
    url: tdb.appUrl,
    identity: 'session',
    clock,
    logs,
    locationMembers: members,
    memberships: { [manager.id]: [{ organisationId: orgA.organisationId, permissions: ['device.trust'] }] },
  });
  production = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await production?.close();
  await tdb?.stop();
});

/** Status and body without the per-request correlation id. */
function comparable(res: { status: number; body: unknown }) {
  const body = structuredClone(res.body) as { error?: { correlationId?: string } };
  delete body.error?.correlationId;
  return { status: res.status, body };
}

/** A manager browser, signed in and stepped up, with a device trusted at orgA's location. */
async function trustedDevice(app_ = app): Promise<{ device: Browser; deviceId: string }> {
  const browser = new Browser(app_);
  expect((await browser.login(manager.email, PASSWORD)).status).toBe(200);
  expect((await browser.send('post', '/auth/step-up', { password: PASSWORD })).status).toBe(200);
  const res = await browser.send('post', '/auth/devices', {
    organisationId: orgA.organisationId,
    locationId: orgA.locationId,
    label: 'Host stand iPad',
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const device = new Browser(app_);
  device.cookies.set(DEVICE_COOKIE, browser.cookies.get(DEVICE_COOKIE)!);
  return { device, deviceId: TrustedDevice.parse(res.body).id };
}

describe('no account enumeration (acceptance 1)', () => {
  it('an unknown address and a wrong password give identical answers', async () => {
    const user = await createStaff(app);
    const unknown = await new Browser(app).login('no-such-person@test.invalid', PASSWORD);
    const wrong = await new Browser(app).login(user.email, 'not the password at all');
    expect(comparable(unknown)).toEqual(comparable(wrong));
    expect(comparable(wrong)).toEqual({
      status: 401,
      body: { error: { type: 'auth', code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect.' } },
    });
    expect(unknown.headers['set-cookie']).toBeUndefined();
  });

  it('an unverified account answers the same, even with the right password', async () => {
    const unverified = await createStaff(app, { verified: false });
    const reference = comparable(await new Browser(app).login('no-such-person@test.invalid', PASSWORD));
    expect(comparable(await new Browser(app).login(unverified.email, PASSWORD))).toEqual(reference);
  });

  it('forgot-password answers the same for known and unknown addresses', async () => {
    const user = await createStaff(app);
    const known = await new Browser(app).send('post', '/auth/password/forgot', { email: user.email });
    const unknown = await new Browser(app).send('post', '/auth/password/forgot', { email: 'ghost@test.invalid' });
    expect(comparable(known)).toEqual(comparable(unknown));
  });
});

describe('brute force (acceptance 2; AUTH-008)', () => {
  it('5 failures in 15 minutes lock the account, email the owner, and refuse even the right password', async () => {
    const user = await createStaff(app);
    for (let i = 0; i < 5; i += 1) {
      expect((await new Browser(app).login(user.email, `wrong guess ${i}`)).status).toBe(401);
    }
    const locked = await new Browser(app).login(user.email, PASSWORD);
    expect(comparable(locked)).toEqual(comparable(await new Browser(app).login('nobody@test.invalid', PASSWORD)));

    const { rows } = await owner.query(`SELECT template FROM email_outbox WHERE user_id = $1`, [user.id]);
    expect(rows).toEqual([{ template: 'account_locked' }]);

    clock.advance(15 * MINUTE);
    expect((await new Browser(app).login(user.email, PASSWORD)).status).toBe(200);
  });

  it('the lock grows: a second lock lasts 30 minutes', async () => {
    const user = await createStaff(app);
    const fail = async (n: number) => {
      for (let i = 0; i < n; i += 1) await new Browser(app).login(user.email, `wrong ${i}`);
    };
    await fail(5);
    clock.advance(15 * MINUTE);
    await fail(5);
    clock.advance(15 * MINUTE);
    expect((await new Browser(app).login(user.email, PASSWORD)).status).toBe(401);
    clock.advance(15 * MINUTE);
    expect((await new Browser(app).login(user.email, PASSWORD)).status).toBe(200);
  });

  it('failures spread over more than 15 minutes do not lock', async () => {
    const user = await createStaff(app);
    for (let i = 0; i < 8; i += 1) {
      await new Browser(app).login(user.email, `slow guess ${i}`);
      clock.advance(4 * MINUTE);
    }
    expect((await new Browser(app).login(user.email, PASSWORD)).status).toBe(200);
  });

  it('simultaneous wrong passwords lock exactly once (the user row is locked per attempt)', async () => {
    const user = await createStaff(app);
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => new Browser(app).login(user.email, `parallel ${i}`)),
    );
    expect(results.every((r) => r.status === 401)).toBe(true);
    const { rows } = await owner.query(`SELECT lock_count FROM user_ WHERE id = $1`, [user.id]);
    expect(rows[0]).toEqual({ lock_count: 1 });
    const emails = await owner.query(`SELECT count(*)::int AS n FROM email_outbox WHERE user_id = $1`, [user.id]);
    expect(emails.rows[0]).toEqual({ n: 1 });
  });

  it('20 failures from one IP in 15 minutes answer 429 for every address', async () => {
    clock.advance(60 * MINUTE);
    for (let i = 0; i < 20; i += 1) {
      await new Browser(app).login(`spray-${i}@test.invalid`, 'whatever it is');
    }
    const user = await createStaff(app);
    const res = await new Browser(app).login(user.email, PASSWORD);
    expect(res.status).toBe(429);
    expect(errorOf(res)).toMatchObject({ type: 'rate_limit', code: 'RATE_LIMITED' });
    clock.advance(15 * MINUTE);
    expect((await new Browser(app).login(user.email, PASSWORD)).status).toBe(200);
  });
});

describe('CSRF (acceptance 7)', () => {
  it('refuses every state-changing request without the session’s token, and changes nothing', async () => {
    const user = await createStaff(app);
    const browser = new Browser(app);
    await browser.login(user.email, PASSWORD);
    const attempts: [method: 'post' | 'put' | 'delete', path: string, body?: object][] = [
      ['post', '/auth/logout'],
      ['post', '/auth/step-up', { password: PASSWORD }],
      ['put', '/auth/pin', { pin: PIN }],
      ['put', '/auth/locale', { locale: 'en' }],
      ['put', '/auth/password', { newPassword: 'would be a fine password' }],
      ['delete', '/auth/sessions'],
      ['post', '/auth/devices', { organisationId: orgA.organisationId, locationId: orgA.locationId, label: 'x' }],
    ];
    for (const [method, path, body] of attempts) {
      for (const csrf of [null, 'forged-token-value']) {
        const res = await browser.send(method, path, body, { csrf });
        expect(res.status, `${method} ${path}`).toBe(403);
        expect(errorOf(res).code).toBe('CSRF_INVALID');
      }
    }
    expect((await browser.send('get', '/me')).status).toBe(200);
    const pin = await owner.query(`SELECT 1 FROM staff_pin WHERE user_id = $1`, [user.id]);
    expect(pin.rows).toEqual([]);
  });

  it('another session’s token does not work', async () => {
    const user = await createStaff(app);
    const [a, b] = [new Browser(app), new Browser(app)];
    await a.login(user.email, PASSWORD);
    await b.login(user.email, PASSWORD);
    expect((await a.send('post', '/auth/logout', undefined, { csrf: b.csrf! })).status).toBe(403);
  });
});

describe('own language, PUT /auth/locale (block B16; decision B7; register DR-50)', () => {
  it('is saved per user, shown by /me, used for emails, and audited once per change', async () => {
    const user = await createStaff(app);
    expect((await new Browser(app).send('put', '/auth/locale', { locale: 'en' })).status).toBe(401);
    const browser = new Browser(app);
    await browser.login(user.email, PASSWORD);
    expect((await browser.send('get', '/me')).body.user.locale).toBe('nl');
    // FEAT-019: de and fr are staff languages now; es is not.
    for (const locale of ['es', 'EN', '']) {
      const res = await browser.send('put', '/auth/locale', { locale });
      expect(res.status, locale).toBe(422);
    }
    expect((await browser.send('put', '/auth/locale', { locale: 'en', userId: manager.id })).status).toBe(422);
    expect((await browser.send('put', '/auth/locale', { locale: 'en' })).status).toBe(204);
    expect((await browser.send('put', '/auth/locale', { locale: 'en' })).status).toBe(204);
    expect((await browser.send('get', '/me')).body.user.locale).toBe('en');
    const audit = await owner.query(
      `SELECT after_json FROM platform_audit_event WHERE action = 'auth.locale_changed' AND actor_id = $1`,
      [user.id],
    );
    expect(audit.rows).toEqual([{ after_json: { locale: 'en', previous: 'nl' } }]);
    await new Browser(app).send('post', '/auth/password/forgot', { email: user.email });
    const outbox = await owner.query(`SELECT locale FROM email_outbox WHERE user_id = $1`, [user.id]);
    expect(outbox.rows).toEqual([{ locale: 'en' }]);
    // Nobody else's language changed.
    const other = await owner.query(`SELECT locale FROM user_ WHERE id = $1`, [manager.id]);
    expect(other.rows).toEqual([{ locale: 'nl' }]);
  });
});

describe('PIN switching (acceptance 4; AUTH-010; DR-18)', () => {
  it('works on a trusted device of a location where the person is a member, and ends the previous session', async () => {
    const { device, deviceId } = await trustedDevice();
    const [anna, bram] = [
      await createStaff(app, { pin: PIN, name: 'Anna' }),
      await createStaff(app, { pin: '736251', name: 'Bram' }),
    ];
    members.push({ userId: anna.id, ...orgA }, { userId: bram.id, organisationId: orgA.organisationId });

    const staff = await device.send('get', `/auth/devices/${deviceId}/staff`);
    expect(staff.body.items.map((s: { name: string }) => s.name)).toEqual(expect.arrayContaining(['Anna', 'Bram']));

    const first = await device.send('post', '/auth/pin-switch', { userId: anna.id, pin: PIN });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(SessionResponse.parse(first.body).session).toMatchObject({
      authMethod: 'pin',
      trustedDeviceId: deviceId,
      activeOrganisationId: orgA.organisationId,
      activeLocationId: orgA.locationId,
    });
    const annaSession = new Browser(app);
    annaSession.cookies.set(SESSION_COOKIE, device.cookies.get(SESSION_COOKIE)!);

    expect((await device.send('post', '/auth/pin-switch', { userId: bram.id, pin: '736251' })).status).toBe(200);
    expect((await annaSession.send('get', '/me')).status).toBe(401);
    expect((await device.send('get', '/me')).body.user.name).toBe('Bram');
  });

  it('refuses a person without a membership at the device’s location, with the wrong-PIN answer', async () => {
    const { device } = await trustedDevice();
    const outsider = await createStaff(app, { pin: PIN });
    members.push({ userId: outsider.id, ...orgB });
    const res = await device.send('post', '/auth/pin-switch', { userId: outsider.id, pin: PIN });
    expect(res.status).toBe(401);
    expect(errorOf(res).code).toBe('PIN_INVALID');
    const unknownUser = await device.send('post', '/auth/pin-switch', {
      userId: '0192f0a0-0000-7000-8000-00000000dead',
      pin: PIN,
    });
    expect(comparable(unknownUser)).toEqual(comparable(res));
  });

  it('refuses without a trusted-device cookie, with a forged one, and after trust is revoked', async () => {
    const member = await createStaff(app, { pin: PIN });
    members.push({ userId: member.id, ...orgA });
    const bare = await new Browser(app).send('post', '/auth/pin-switch', { userId: member.id, pin: PIN });
    expect(bare.status).toBe(401);
    expect(errorOf(bare).code).toBe('DEVICE_NOT_TRUSTED');
    const forged = new Browser(app);
    forged.cookies.set(DEVICE_COOKIE, 'A'.repeat(43));
    expect(errorOf(await forged.send('post', '/auth/pin-switch', { userId: member.id, pin: PIN })).code).toBe(
      'DEVICE_NOT_TRUSTED',
    );

    const { device, deviceId } = await trustedDevice();
    expect((await device.send('post', '/auth/pin-switch', { userId: member.id, pin: PIN })).status).toBe(200);
    const admin = new Browser(app);
    await admin.login(manager.email, PASSWORD);
    await admin.send('post', '/auth/step-up', { password: PASSWORD });
    expect((await admin.send('delete', `/auth/devices/${deviceId}`)).status).toBe(204);
    expect((await device.send('get', '/me')).status).toBe(401);
    expect(errorOf(await device.send('post', '/auth/pin-switch', { userId: member.id, pin: PIN })).code).toBe(
      'DEVICE_NOT_TRUSTED',
    );
  });

  it('5 wrong PINs disable PIN switching for that person on that device until a password sign-in', async () => {
    const { device } = await trustedDevice();
    const { device: otherDevice } = await trustedDevice();
    const member = await createStaff(app, { pin: PIN });
    members.push({ userId: member.id, ...orgA });
    for (let i = 0; i < 4; i += 1) {
      expect(errorOf(await device.send('post', '/auth/pin-switch', { userId: member.id, pin: '000000' })).code).toBe(
        'PIN_INVALID',
      );
    }
    const fifth = await device.send('post', '/auth/pin-switch', { userId: member.id, pin: '000000' });
    expect(fifth.status).toBe(403);
    expect(errorOf(fifth).code).toBe('PIN_SWITCH_DISABLED');
    // Even the right PIN is refused now, on this device only.
    expect(errorOf(await device.send('post', '/auth/pin-switch', { userId: member.id, pin: PIN })).code).toBe(
      'PIN_SWITCH_DISABLED',
    );
    expect((await otherDevice.send('post', '/auth/pin-switch', { userId: member.id, pin: PIN })).status).toBe(200);

    expect((await new Browser(app).login(member.email, PASSWORD)).status).toBe(200);
    expect((await device.send('post', '/auth/pin-switch', { userId: member.id, pin: PIN })).status).toBe(200);
  });

  it('PIN attempts are limited per device', async () => {
    const { device } = await trustedDevice();
    const people = await Promise.all(Array.from({ length: 8 }, () => createStaff(app, { pin: PIN })));
    for (const p of people) members.push({ userId: p.id, ...orgA });
    let limited = false;
    for (const p of people) {
      for (let i = 0; i < 4 && !limited; i += 1) {
        const res = await device.send('post', '/auth/pin-switch', { userId: p.id, pin: '999999' });
        limited = res.status === 429;
      }
    }
    expect(limited).toBe(true);
    clock.advance(16 * MINUTE);
  });

  it('a PIN can be set only from a password session', async () => {
    const { device } = await trustedDevice();
    const member = await createStaff(app, { pin: PIN });
    members.push({ userId: member.id, ...orgA });
    await device.send('post', '/auth/pin-switch', { userId: member.id, pin: PIN });
    const res = await device.send('put', '/auth/pin', { pin: '111222' });
    expect(res.status).toBe(403);
    expect(errorOf(res).code).toBe('PASSWORD_SESSION_REQUIRED');
  });
});

describe('step-up (acceptance 5; AUTH-009)', () => {
  it('a PIN session is refused every sensitive action until step-up, which then holds for 10 minutes', async () => {
    const { device } = await trustedDevice();
    const member = await createStaff(app, { pin: PIN });
    members.push({ userId: member.id, ...orgA });
    await device.send('post', '/auth/pin-switch', { userId: member.id, pin: PIN });

    const sensitive = () => device.send('put', '/auth/password', { newPassword: 'pin user new password 1' });
    const before = await sensitive();
    expect(before.status).toBe(403);
    expect(errorOf(before).code).toBe('STEP_UP_REQUIRED');
    expect(errorOf(await device.send('post', '/auth/devices', { ...orgA, label: 'x' })).code).toBe('STEP_UP_REQUIRED');

    expect((await device.send('post', '/auth/step-up', { password: 'not it at all' })).status).toBe(401);
    expect((await device.send('post', '/auth/step-up', { password: PASSWORD })).status).toBe(200);
    clock.advance(9 * MINUTE);
    expect((await device.send('get', '/me')).body.session.stepUpUntil).not.toBeNull();
    clock.advance(1 * MINUTE);
    expect(errorOf(await sensitive()).code).toBe('STEP_UP_REQUIRED');
    expect((await device.send('get', '/me')).body.session.stepUpUntil).toBeNull();
  });

  it('trusting a device needs device.trust in that location’s organisation: 404 out of scope', async () => {
    const browser = new Browser(app);
    await browser.login(manager.email, PASSWORD);
    await browser.send('post', '/auth/step-up', { password: PASSWORD });
    const res = await browser.send('post', '/auth/devices', { ...orgB, label: 'Not ours' });
    expect(res.status).toBe(404);
    // A location of the manager's organisation that is not this one is unknown too.
    const mixed = await browser.send('post', '/auth/devices', {
      organisationId: orgA.organisationId,
      locationId: orgB.locationId,
      label: 'Mixed',
    });
    expect(mixed.status).toBe(404);
  });

  it('repeated wrong step-ups are rate limited', async () => {
    const user = await createStaff(app);
    const browser = new Browser(app);
    await browser.login(user.email, PASSWORD);
    for (let i = 0; i < 5; i += 1) await browser.send('post', '/auth/step-up', { password: `nope ${i}` });
    expect((await browser.send('post', '/auth/step-up', { password: PASSWORD })).status).toBe(429);
    clock.advance(16 * MINUTE);
  });
});

describe('race on reset-token use', () => {
  it('of simultaneous uses of one link, exactly one succeeds', async () => {
    const user = await createStaff(app);
    const token = await app.get(AuthService).issuePasswordResetToken(user.id);
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        new Browser(app).send('post', '/auth/password/reset', { token, newPassword: `racing new password ${i}` }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([204, 400, 400, 400, 400, 400]);
    const winner = results.findIndex((r) => r.status === 204);
    expect((await new Browser(app).login(user.email, `racing new password ${winner}`)).status).toBe(200);
  });

  it('a reset also revokes PIN-based sessions and lifts the PIN lock', async () => {
    const { device } = await trustedDevice();
    const member = await createStaff(app, { pin: PIN });
    members.push({ userId: member.id, ...orgA });
    for (let i = 0; i < 5; i += 1) await device.send('post', '/auth/pin-switch', { userId: member.id, pin: '000000' });
    const { device: other } = await trustedDevice();
    await other.send('post', '/auth/pin-switch', { userId: member.id, pin: PIN });

    const token = await app.get(AuthService).issuePasswordResetToken(member.id);
    await new Browser(app).send('post', '/auth/password/reset', { token, newPassword: 'reset for pin user 2026' });
    expect((await other.send('get', '/me')).status).toBe(401);
    expect((await device.send('post', '/auth/pin-switch', { userId: member.id, pin: PIN })).status).toBe(200);
  });
});

describe('production wiring (blocks B05, B06)', () => {
  it('signs in for real; without a membership device trust is out of scope and no location is listed', async () => {
    const user = await createStaff(production);
    const browser = new Browser(production);
    expect((await browser.login(user.email, PASSWORD)).status).toBe(200);
    expect((await browser.send('get', '/me')).status).toBe(200);
    await browser.send('post', '/auth/step-up', { password: PASSWORD });
    expect((await browser.send('post', '/auth/devices', { ...orgA, label: 'x' })).status).toBe(404);
    // The location routes: signed in, but this user has no membership there (404, not 401).
    expect((await browser.send('get', `/orgs/${orgA.organisationId}/locations`)).status).toBe(404);
  });
});

describe('no password, PIN or token in any response, log or row (acceptance 8)', () => {
  it('scans everything the flows above produced', async () => {
    // Everything written to stdout and stderr during the flows counts as log
    // output too, not only the application's logger.
    const streamed: string[] = [];
    const originals = {
      out: process.stdout.write.bind(process.stdout),
      err: process.stderr.write.bind(process.stderr),
    };
    const tap =
      (original: typeof process.stdout.write) =>
      (chunk: unknown, ...rest: unknown[]): boolean => {
        streamed.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk as Uint8Array).toString());
        return (original as (...args: unknown[]) => boolean)(chunk, ...rest);
      };
    process.stdout.write = tap(originals.out) as typeof process.stdout.write;
    process.stderr.write = tap(originals.err) as typeof process.stderr.write;
    try {
      await runFlows();
    } finally {
      process.stdout.write = originals.out;
      process.stderr.write = originals.err;
    }
    const { secrets, bodies } = flowResult!;
    const logText = [...logs, ...streamed].join('\n');
    for (const secret of secrets) {
      expect(bodies.includes(secret), `response body leaks ${secret.slice(0, 4)}…`).toBe(false);
      expect(logText.includes(secret), `log leaks ${secret.slice(0, 4)}…`).toBe(false);
    }
    expect(logs.length).toBeGreaterThan(0);

    // Six-digit PINs can occur by chance in hex dumps; PIN storage is pinned by
    // the Argon2id CHECK on staff_pin. The long secrets must never appear.
    const longSecrets = secrets.filter((secret) => secret.length > 6);
    const tables = [
      'user_',
      'password_credential',
      'staff_pin',
      'session',
      'one_time_token',
      'trusted_device',
      'audit_event',
      'platform_audit_event',
      'email_outbox',
      'auth_attempt',
      'pin_failure',
    ];
    for (const table of tables) {
      const { rows } = await owner.query<{ dump: string }>(
        `SELECT coalesce(string_agg(t::text, ' '), '') AS dump FROM ${table} t`,
      );
      for (const secret of longSecrets) {
        expect(rows[0]!.dump.includes(secret), `${table} stores ${secret.slice(0, 4)}… in clear`).toBe(false);
      }
    }
  });
});

let flowResult: { secrets: string[]; bodies: string } | undefined;

/** Every auth flow once, with known secrets (acceptance 8). */
async function runFlows(): Promise<void> {
  {
    const user = await createStaff(app, { pin: PIN });
    members.push({ userId: user.id, ...orgA });
    const browser = new Browser(app);
    await browser.login(user.email, PASSWORD);
    await browser.login(user.email, 'a wrong password value');
    await browser.send('post', '/auth/step-up', { password: PASSWORD });
    await browser.send('put', '/auth/pin', { pin: '594817' });
    const resetToken = await app.get(AuthService).issuePasswordResetToken(user.id);
    await new Browser(app).send('post', '/auth/password/reset', {
      token: resetToken,
      newPassword: 'scanned new password 1',
    });
    const { device } = await trustedDevice();
    await device.send('post', '/auth/pin-switch', { userId: user.id, pin: '594817' });
    await device.send('post', '/auth/pin-switch', { userId: user.id, pin: '111111' });

    const secrets = [
      PASSWORD,
      'a wrong password value',
      'scanned new password 1',
      PIN,
      '594817',
      '111111',
      resetToken,
      browser.cookies.get(SESSION_COOKIE)!,
      device.cookies.get(DEVICE_COOKIE)!,
    ];
    const bodies = [...browser.seen, ...device.seen].map((r) => r.text ?? '').join('\n');
    flowResult = { secrets, bodies };
  }
}
