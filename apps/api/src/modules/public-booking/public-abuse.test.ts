import { TEST_CAPTCHA_TOKEN } from '@guestit/contracts';
import { describe, expect, it } from 'vitest';
import { captchaProviderFromEnv, captchaVerifierFor, TestDoubleCaptcha, UnconfiguredCaptcha } from './public-abuse';

// Block B37 (register DR-77): the captcha provider comes from CAPTCHA_PROVIDER;
// the test double never runs in production.

describe('CAPTCHA_PROVIDER', () => {
  it('unset or "unconfigured" is the production default, which verifies nothing', async () => {
    expect(captchaProviderFromEnv({})).toBe('unconfigured');
    expect(captchaProviderFromEnv({ CAPTCHA_PROVIDER: ' unconfigured ' })).toBe('unconfigured');
    const verifier = captchaVerifierFor('unconfigured');
    expect(verifier).toBeInstanceOf(UnconfiguredCaptcha);
    expect(await verifier.verify(TEST_CAPTCHA_TOKEN, null)).toBe(false);
  });

  it('"test" binds the test double outside production: exactly the agreed answer verifies', async () => {
    expect(captchaProviderFromEnv({ CAPTCHA_PROVIDER: 'test', NODE_ENV: 'development' })).toBe('test');
    const verifier = captchaVerifierFor('test');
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
