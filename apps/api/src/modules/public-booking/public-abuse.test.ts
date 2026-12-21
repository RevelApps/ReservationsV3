import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TEST_CAPTCHA_TOKEN } from '@guestit/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CAPTCHA_PROVIDERS,
  CAPTCHA_SETTINGS,
  captchaFromEnv,
  CaptchaVerifier,
  captchaProviderFromEnv,
  TestDoubleCaptcha,
  TURNSTILE_SITEVERIFY_URL,
  TurnstileCaptcha,
  turnstileHostnames,
  UnconfiguredCaptcha,
} from './public-abuse';

// Block B37 (register DR-77): the captcha provider comes from CAPTCHA_PROVIDER;
// the test double never runs in production. DR-67 a, DR-77 a: Cloudflare
// Turnstile is the provider for now. Cloudflare is never called here: every
// siteverify answer comes from a fake fetch. The keys are obvious fakes.

const SECRET = 'test-secret';
const SITE_KEY = 'test-site-key';
const TOKEN = 'turnstile-token-from-the-widget';
const turnstileEnv = {
  CAPTCHA_PROVIDER: 'turnstile',
  TURNSTILE_SECRET_KEY: SECRET,
  TURNSTILE_SITE_KEY: SITE_KEY,
  PUBLIC_BOOKING_BASE_URL: 'https://book.example.test',
  APP_BASE_URL: 'https://staff.example.test',
};

describe('CAPTCHA_PROVIDER', () => {
  it('unset or "unconfigured" is the default, which verifies nothing', async () => {
    expect(captchaProviderFromEnv({})).toBe('unconfigured');
    expect(captchaProviderFromEnv({ CAPTCHA_PROVIDER: ' unconfigured ' })).toBe('unconfigured');
    const { settings, verifier } = captchaFromEnv({});
    expect(settings).toEqual({ provider: 'unconfigured' });
    expect(verifier).toBeInstanceOf(UnconfiguredCaptcha);
    expect(await verifier.verify(TEST_CAPTCHA_TOKEN, null)).toBe(false);
  });

  it('"test" binds the test double outside production: exactly the agreed answer verifies', async () => {
    expect(captchaProviderFromEnv({ CAPTCHA_PROVIDER: 'test', NODE_ENV: 'development' })).toBe('test');
    const { settings, verifier } = captchaFromEnv({ CAPTCHA_PROVIDER: 'test', NODE_ENV: 'development' });
    expect(settings).toEqual({ provider: 'test' });
    expect(verifier).toBeInstanceOf(TestDoubleCaptcha);
    expect(await verifier.verify(TEST_CAPTCHA_TOKEN, null)).toBe(true);
    expect(await verifier.verify('something-else', null)).toBe(false);
    expect(await verifier.verify('', null)).toBe(false);
  });

  it('refuses the test double in production and any unknown provider', () => {
    expect(() => captchaProviderFromEnv({ CAPTCHA_PROVIDER: 'test', NODE_ENV: 'production' })).toThrow(
      /not allowed in production/,
    );
    expect(() => captchaProviderFromEnv({ CAPTCHA_PROVIDER: 'recaptcha' })).toThrow(/unknown provider/);
  });
});

describe('the api starts without any Turnstile setting (trial environment)', () => {
  const TURNSTILE_VARS = ['TURNSTILE_SECRET_KEY', 'TURNSTILE_SITE_KEY', 'TURNSTILE_ALLOWED_HOSTNAMES'];
  const start = async (provider: string | undefined) => {
    vi.stubEnv('CAPTCHA_PROVIDER', provider);
    for (const name of TURNSTILE_VARS) vi.stubEnv(name, undefined);
    const module = await Test.createTestingModule({ providers: CAPTCHA_PROVIDERS }).compile();
    return { settings: module.get(CAPTCHA_SETTINGS), verifier: module.get(CaptchaVerifier) };
  };
  afterEach(() => vi.unstubAllEnvs());

  it('CAPTCHA_PROVIDER unset: starts with the unconfigured provider, which verifies nothing (as before)', async () => {
    const { settings, verifier } = await start(undefined);
    expect(settings).toEqual({ provider: 'unconfigured' });
    expect(verifier).toBeInstanceOf(UnconfiguredCaptcha);
    expect(await verifier.verify(TEST_CAPTCHA_TOKEN, '203.0.113.7')).toBe(false);
  });

  it('CAPTCHA_PROVIDER=test: starts with the test double (as before)', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const { settings, verifier } = await start('test');
    expect(settings).toEqual({ provider: 'test' });
    expect(verifier).toBeInstanceOf(TestDoubleCaptcha);
    expect(await verifier.verify(TEST_CAPTCHA_TOKEN, null)).toBe(true);
  });

  it('only CAPTCHA_PROVIDER=turnstile needs the keys: then the start fails', async () => {
    await expect(start('turnstile')).rejects.toThrow('CAPTCHA_PROVIDER=turnstile needs TURNSTILE_SECRET_KEY');
  });
});

describe('CAPTCHA_PROVIDER=turnstile at start', () => {
  it('binds Turnstile and exposes only the site key to the pages', () => {
    const { settings, verifier } = captchaFromEnv({ ...turnstileEnv, NODE_ENV: 'production' });
    expect(settings).toEqual({ provider: 'turnstile', siteKey: SITE_KEY });
    expect(verifier).toBeInstanceOf(TurnstileCaptcha);
    expect(JSON.stringify(settings)).not.toContain(SECRET);
    expect(JSON.stringify(verifier)).not.toContain(SECRET);
  });

  it('refuses to start without the secret key, and does not echo any key', () => {
    for (const secret of [undefined, '', '   ']) {
      const start = () => captchaFromEnv({ ...turnstileEnv, TURNSTILE_SECRET_KEY: secret });
      expect(start).toThrow('CAPTCHA_PROVIDER=turnstile needs TURNSTILE_SECRET_KEY');
    }
    try {
      captchaFromEnv({ ...turnstileEnv, TURNSTILE_SECRET_KEY: '' });
    } catch (error) {
      expect((error as Error).message).not.toContain(SITE_KEY);
    }
  });

  it('refuses to start when the site key is the secret key, naming the variables and never the value', () => {
    // A secret pasted as the site key would go to every booking and sign-up page (review round 2).
    for (const key of [SECRET, ' test-secret ']) {
      let message = 'started';
      try {
        captchaFromEnv({ ...turnstileEnv, TURNSTILE_SITE_KEY: key });
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toBe('TURNSTILE_SITE_KEY must differ from TURNSTILE_SECRET_KEY');
      expect(message).not.toContain(SECRET);
    }
  });

  it('a base address without a host adds no hostname, and a success without one is refused', async () => {
    // Review round 2: `file:///book` has the empty hostname, which must never be allowed.
    expect(turnstileHostnames({ PUBLIC_BOOKING_BASE_URL: 'file:///book' })).toEqual([]);
    expect(
      turnstileHostnames({ PUBLIC_BOOKING_BASE_URL: 'file:///book', APP_BASE_URL: 'https://staff.example.test' }),
    ).toEqual(['staff.example.test']);
    const fetchFn = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(JSON.stringify({ success: true }), { status: 200 })),
    );
    const { verifier } = captchaFromEnv({ ...turnstileEnv, PUBLIC_BOOKING_BASE_URL: 'file:///book' }, fetchFn);
    expect(await verifier.verify(TOKEN, null)).toBe(false);
    // Also when an empty name reaches the verifier some other way.
    expect(await new TurnstileCaptcha(SECRET, ['', 'book.example.test'], fetchFn).verify(TOKEN)).toBe(false);
  });

  it('refuses to start without the site key', () => {
    expect(() => captchaFromEnv({ ...turnstileEnv, TURNSTILE_SITE_KEY: '' })).toThrow(
      'CAPTCHA_PROVIDER=turnstile needs TURNSTILE_SITE_KEY',
    );
  });

  it('refuses to start without any allowed hostname', () => {
    expect(() => captchaFromEnv({ ...turnstileEnv, PUBLIC_BOOKING_BASE_URL: '', APP_BASE_URL: undefined })).toThrow(
      /TURNSTILE_ALLOWED_HOSTNAMES/,
    );
  });

  it('derives the hostnames from the booking and staff addresses, or takes the listed ones', () => {
    expect(turnstileHostnames(turnstileEnv)).toEqual(['book.example.test', 'staff.example.test']);
    expect(
      turnstileHostnames({ ...turnstileEnv, TURNSTILE_ALLOWED_HOSTNAMES: ' Book.Example.test, other.example.test ,' }),
    ).toEqual(['book.example.test', 'other.example.test']);
    expect(() => turnstileHostnames({ TURNSTILE_ALLOWED_HOSTNAMES: 'https://book.example.test' })).toThrow(
      /not a hostname/,
    );
    expect(() => turnstileHostnames({ TURNSTILE_ALLOWED_HOSTNAMES: 'book.example.test:443' })).toThrow(
      /not a hostname/,
    );
  });

  // Cloudflare's public testing keys (DR-77): they pass, fail or challenge every token.
  const TEST_SITE_KEYS = [
    '1x00000000000000000000AA',
    '2x00000000000000000000AB',
    '1x00000000000000000000BB',
    '2x00000000000000000000BB',
    '3x00000000000000000000FF',
  ];
  const TEST_SECRET_KEYS = [
    '1x0000000000000000000000000000000AA',
    '2x0000000000000000000000000000000AA',
    '3x0000000000000000000000000000000AA',
  ];

  it("refuses Cloudflare's test keys in production, naming the variable and never the value", () => {
    const refused = (env: NodeJS.ProcessEnv) => {
      try {
        captchaFromEnv({ ...turnstileEnv, NODE_ENV: 'production', ...env });
      } catch (error) {
        return (error as Error).message;
      }
      return 'started';
    };
    for (const key of TEST_SITE_KEYS) {
      const message = refused({ TURNSTILE_SITE_KEY: key });
      expect(message, key).toBe(
        'TURNSTILE_SITE_KEY is a Cloudflare Turnstile test key, which is not allowed in production',
      );
      expect(message).not.toContain(key);
    }
    for (const key of TEST_SECRET_KEYS) {
      const message = refused({ TURNSTILE_SECRET_KEY: ` ${key} ` });
      expect(message, key).toBe(
        'TURNSTILE_SECRET_KEY is a Cloudflare Turnstile test key, which is not allowed in production',
      );
      expect(message).not.toContain(key);
    }
  });

  it("accepts Cloudflare's test keys outside production", () => {
    for (const NODE_ENV of ['development', 'test', undefined]) {
      for (const [site, secret] of TEST_SITE_KEYS.map((site, i) => [site, TEST_SECRET_KEYS[i % 3]!])) {
        const { settings, verifier } = captchaFromEnv({
          ...turnstileEnv,
          NODE_ENV,
          TURNSTILE_SITE_KEY: site,
          TURNSTILE_SECRET_KEY: secret,
        });
        expect(settings).toEqual({ provider: 'turnstile', siteKey: site });
        expect(verifier).toBeInstanceOf(TurnstileCaptcha);
      }
    }
  });
});

describe('TurnstileCaptcha (siteverify mocked)', () => {
  afterEach(() => vi.restoreAllMocks());

  const answer = (body: unknown, status = 200) =>
    vi.fn<typeof fetch>(() => Promise.resolve(new Response(JSON.stringify(body), { status })));
  // Typed as the guard sees it: the guard still hands over the client address.
  const captcha = (fetchFn: typeof fetch, timeoutMs?: number): CaptchaVerifier =>
    new TurnstileCaptcha(SECRET, ['book.example.test', 'staff.example.test'], fetchFn, timeoutMs);
  const logged = () => {
    const spies = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((level) =>
      vi.spyOn(Logger.prototype, level).mockImplementation(() => undefined),
    );
    return () => JSON.stringify(spies.flatMap((spy) => spy.mock.calls));
  };

  it('accepts a successful answer for an allowed hostname, sending only secret and token (no remoteip)', async () => {
    const fetchFn = answer({ success: true, hostname: 'book.example.test', 'error-codes': [] });
    expect(await captcha(fetchFn).verify(TOKEN, '203.0.113.7')).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe(TURNSTILE_SITEVERIFY_URL);
    expect(init?.method).toBe('POST');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    const form = init?.body as URLSearchParams;
    expect(form.get('secret')).toBe(SECRET);
    expect(form.get('response')).toBe(TOKEN);
    // DR-77, data minimisation: the guest's IP never goes to Cloudflare.
    expect([...form.keys()].sort()).toEqual(['response', 'secret']);
    expect(form.has('remoteip')).toBe(false);
    expect(form.toString()).not.toContain('203.0.113.7');
  });

  it('sends no client address when it is unknown either; hostnames compare case-insensitively', async () => {
    const fetchFn = answer({ success: true, hostname: 'Staff.Example.TEST' });
    expect(await captcha(fetchFn).verify(TOKEN, null)).toBe(true);
    expect((fetchFn.mock.calls[0]![1]?.body as URLSearchParams).has('remoteip')).toBe(false);
  });

  it('refuses a token Cloudflare does not accept, and logs neither the secret nor the token', async () => {
    const logs = logged();
    const fetchFn = answer({ success: false, 'error-codes': ['invalid-input-response'] });
    expect(await captcha(fetchFn).verify(TOKEN, '203.0.113.7')).toBe(false);
    expect(logs()).toContain('invalid-input-response');
    expect(logs()).not.toContain(SECRET);
    expect(logs()).not.toContain(TOKEN);
  });

  it('refuses a token solved on a hostname that is not allowed (or none)', async () => {
    expect(await captcha(answer({ success: true, hostname: 'evil.example.test' })).verify(TOKEN, null)).toBe(false);
    expect(await captcha(answer({ success: true })).verify(TOKEN, null)).toBe(false);
  });

  it('refuses when Cloudflare answers an error status or an unexpected body', async () => {
    expect(await captcha(answer({ success: true, hostname: 'book.example.test' }, 500)).verify(TOKEN, null)).toBe(
      false,
    );
    expect(await captcha(answer({ hostname: 'book.example.test' })).verify(TOKEN, null)).toBe(false);
    const notJson = vi.fn<typeof fetch>(() => Promise.resolve(new Response('<html>', { status: 200 })));
    expect(await captcha(notJson).verify(TOKEN, null)).toBe(false);
  });

  it('refuses when Cloudflare cannot be reached', async () => {
    const logs = logged();
    const down = vi.fn<typeof fetch>(() => Promise.reject(new TypeError('fetch failed')));
    expect(await captcha(down).verify(TOKEN, null)).toBe(false);
    expect(logs()).toContain('unreachable');
    expect(logs()).not.toContain(SECRET);
  });

  it('gives up after the timeout and refuses (fail closed)', async () => {
    const logs = logged();
    const hangs = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    );
    const started = Date.now();
    expect(await captcha(hangs, 50).verify(TOKEN, null)).toBe(false);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(hangs.mock.calls[0]![1]?.signal?.aborted).toBe(true);
    expect(logs()).toContain('timed out');
  });
});
