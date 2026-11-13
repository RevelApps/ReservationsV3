import type { Request } from 'express';
import { describe, expect, it } from 'vitest';
import { trustProxySetting } from '../../configure-app';
import { AUTH_LIMITS, lockDuration } from './auth-limits';
import { readCookie, sessionCookieName } from './cookies';
import { passwordViolations } from './password-policy';
import { matchesHash, newToken, SecretHasher, sha256 } from './secrets';
import { sessionInfo } from './session.service';

// Block B05 unit tests: hashing, token handling, expiry arithmetic, the
// password policy, cookie parsing and configuration.

describe('secrets', () => {
  const hasher = new SecretHasher();

  it('hashes with Argon2id at the OWASP baseline and verifies only the right secret', async () => {
    const hash = await hasher.hash('a long staff password');
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(hash).not.toContain('a long staff password');
    expect(await hasher.verify(hash, 'a long staff password')).toBe(true);
    expect(await hasher.verify(hash, 'a long staff passwore')).toBe(false);
    expect(await hasher.verify('not a hash', 'x')).toBe(false);
  });

  it('salts every hash: the same PIN never hashes the same twice', async () => {
    expect(await hasher.hash('482915')).not.toBe(await hasher.hash('482915'));
  });

  it('verifyNothing does the same work and always fails', async () => {
    const started = performance.now();
    await expect(hasher.verifyNothing('anything')).resolves.toBe(false);
    expect(performance.now() - started).toBeGreaterThan(1);
  });

  it('tokens are 256-bit base64url and compared by hash', () => {
    const token = newToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(newToken()).not.toBe(token);
    expect(sha256(token)).toHaveLength(32);
    expect(matchesHash(token, sha256(token))).toBe(true);
    expect(matchesHash(`${token}x`, sha256(token))).toBe(false);
    expect(matchesHash(undefined, sha256(token))).toBe(false);
    expect(matchesHash('', sha256(''))).toBe(false);
  });
});

describe('limits and expiry (decision B2)', () => {
  it('session 7 days idle, 30 days absolute, step-up 10 minutes', () => {
    expect(AUTH_LIMITS.sessionIdleMs).toBe(7 * 24 * 3600_000);
    expect(AUTH_LIMITS.sessionAbsoluteMs).toBe(30 * 24 * 3600_000);
    expect(AUTH_LIMITS.stepUpMs).toBe(10 * 60_000);
    expect(AUTH_LIMITS.resetTokenMs).toBe(30 * 60_000);
    expect([AUTH_LIMITS.accountFailures, AUTH_LIMITS.ipFailures, AUTH_LIMITS.pinFailures]).toEqual([5, 20, 5]);
  });

  it('each further lock lasts twice as long, at most 24 hours', () => {
    expect([0, 1, 2, 3].map(lockDuration)).toEqual([15, 30, 60, 120].map((m) => m * 60_000));
    expect(lockDuration(20)).toBe(24 * 3600_000);
  });

  it('reports the step-up window only while it lasts', () => {
    const now = new Date('2026-11-13T12:00:00Z');
    const session = {
      id: '0192f0a0-0000-7000-8000-000000000001',
      userId: 'u',
      authMethod: 'pin' as const,
      activeOrganisationId: null,
      activeLocationId: null,
      trustedDeviceId: null,
      csrfTokenHash: sha256('x'),
      idleExpiresAt: new Date('2026-11-20T12:00:00Z'),
      absoluteExpiresAt: new Date('2026-12-13T12:00:00Z'),
    };
    expect(sessionInfo({ ...session, stepUpAt: new Date(now.getTime() - 5 * 60_000) }, now).stepUpUntil).toBe(
      '2026-11-13T12:05:00.000Z',
    );
    expect(sessionInfo({ ...session, stepUpAt: new Date(now.getTime() - 10 * 60_000) }, now).stepUpUntil).toBeNull();
    expect(sessionInfo({ ...session, stepUpAt: null }, now).stepUpUntil).toBeNull();
  });
});

describe('password policy', () => {
  it('needs 12 characters, at most 128, and refuses common and email-based passwords', () => {
    expect(passwordViolations('short pass')).toEqual(['too_short']);
    expect(passwordViolations('x'.repeat(129))).toEqual(['too_long', 'common']);
    expect(passwordViolations('Password1234')).toEqual(['common']);
    expect(passwordViolations('aaaaaaaaaaaaaa')).toEqual(['common']);
    expect(passwordViolations('anna.devries-2026!', 'anna.devries@example.nl')).toEqual(['contains_email']);
    expect(passwordViolations('correct horse battery 7', 'anna@example.nl')).toEqual([]);
  });

  it('counts characters, not bytes', () => {
    expect(passwordViolations('ééééééééééé1')).toEqual([]);
  });
});

describe('cookies and configuration', () => {
  const req = (cookie?: string) => ({ headers: cookie ? { cookie } : {} }) as Request;

  it('reads one cookie from the header', () => {
    expect(readCookie(req('a=1; guestit_session=abc%2Fdef; b=2'), 'guestit_session')).toBe('abc/def');
    expect(readCookie(req('guestit_session_x=1'), 'guestit_session')).toBeUndefined();
    expect(readCookie(req(), 'guestit_session')).toBeUndefined();
    expect(readCookie(req('guestit_session=%E0%A4%A'), 'guestit_session')).toBeUndefined();
  });

  it('SESSION_COOKIE_NAME may rename the session cookie, but only with the __Host- prefix', () => {
    expect(sessionCookieName({})).toBe('__Host-guestit_session');
    expect(sessionCookieName({ SESSION_COOKIE_NAME: '__Host-staging_session' })).toBe('__Host-staging_session');
    expect(() => sessionCookieName({ SESSION_COOKIE_NAME: 'guestit_session' })).toThrow(/__Host-/);
    expect(() => sessionCookieName({ SESSION_COOKIE_NAME: '__Host-a;b' })).toThrow(/__Host-/);
  });

  it('TRUST_PROXY: unset = none, a number = hops, otherwise the Express list', () => {
    expect(trustProxySetting(undefined)).toBeUndefined();
    expect(trustProxySetting(' ')).toBeUndefined();
    expect(trustProxySetting('1')).toBe(1);
    expect(trustProxySetting('loopback, 10.0.0.0/8')).toBe('loopback, 10.0.0.0/8');
  });
});
