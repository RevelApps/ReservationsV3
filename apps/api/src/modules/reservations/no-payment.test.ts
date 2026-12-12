import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { paymentProviderFor, paymentsLive, paymentsSetupFromEnv } from '../payments/payments.config';

// Block B13 acceptance 8 (decision B19): deposits are recorded as required or
// waived; no code path charges or refunds money in V1. The reservation and
// capacity code must not reach for a payment provider or a charge/refund call.
//
// FEAT-025 P2 (ADR 0020 "Payments adapter", Proposed; DR-171 b): the one
// exception is the online sale of gift cards and packages. Only the modules in
// PAYMENT_ALLOWLIST may hold payment code; every other module is scanned. The
// shop is off in production unless GIFT_CARD_SHOP_LIVE=true, and the simulated
// provider never runs in production.

const MODULES = join(__dirname, '..');
const DIRS = ['reservations', 'capacity', 'assignments'].map((dir) => join(MODULES, dir));
const MONEY = /\b(stripe|mollie|adyen|paypal|charge\s*\(|refund\s*\(|capture\s*\(|createPayment|paymentIntent)/i;
/** A payment provider by name or address (FEAT-025 P2): only the allowlisted modules may reach one. */
const PROVIDER = /\b(paynl|pay\.nl|PaymentProvider)\b/;
/** ADR 0020 and DR-171 (b): the payments port and the gift card shop. Nothing else. */
const PAYMENT_ALLOWLIST = ['payments', 'gift-card-shop'];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return name.endsWith('.ts') && !name.endsWith('.test.ts') ? [path] : [];
  });
}

function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

describe('no payment in V1 (decision B19)', () => {
  it('no reservation, capacity or assignment code charges, captures or refunds', () => {
    const offenders = DIRS.flatMap((dir) =>
      readdirSync(dir)
        .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
        .filter((name) => MONEY.test(readFileSync(join(dir, name), 'utf8')))
        .map((name) => `${dir}/${name}`),
    );
    expect(offenders).toEqual([]);
  });

  it('the pattern recognises a charge call', () => {
    expect(MONEY.test('await provider.charge(amount)')).toBe(true);
    expect(MONEY.test('deposit_required: true')).toBe(false);
    expect(PROVIDER.test("fetch('https://connect.pay.nl/v1/orders')")).toBe(true);
    expect(withoutComments('// a stripe\nconst x = 1;')).not.toMatch(MONEY);
    expect(withoutComments('/* refund( */ provider.refund(id)')).toMatch(MONEY);
  });

  it('outside the payments module and the gift card shop, no module charges, refunds or reaches a provider (ADR 0020)', () => {
    const modules = readdirSync(MODULES).filter((name) => statSync(join(MODULES, name)).isDirectory());
    expect(modules).toEqual(expect.arrayContaining(PAYMENT_ALLOWLIST));
    const offenders = modules
      .filter((name) => !PAYMENT_ALLOWLIST.includes(name))
      .flatMap((name) => sources(join(MODULES, name)))
      .filter((path) => {
        // Code only: a comment may use these words in their plain sense (a turn-time stripe).
        const text = withoutComments(readFileSync(path, 'utf8'));
        return MONEY.test(text) || PROVIDER.test(text);
      })
      .map((path) => path.slice(MODULES.length + 1));
    expect(offenders).toEqual([]);
  });

  it('the simulated provider never runs in production (ADR 0020)', () => {
    const setup = paymentsSetupFromEnv({
      NODE_ENV: 'production',
      PAYMENTS_PROVIDER: 'simulated',
      GIFT_CARD_SHOP_LIVE: 'true',
    });
    expect(setup.provider).toBeNull();
    expect(paymentProviderFor(setup, { NODE_ENV: 'production' })).toBeNull();
    expect(paymentsLive(setup)).toBe(false);
  });

  it('in production the gift card shop is off unless GIFT_CARD_SHOP_LIVE=true (ADR 0020, DR-171 b)', () => {
    const paynl = {
      NODE_ENV: 'production',
      PAYMENTS_PROVIDER: 'paynl',
      PAYNL_TOKEN_CODE: 'AT-1234-5678',
      PAYNL_API_TOKEN: 'x',
      PAYNL_SERVICE_ID: 'SL-1234-5678',
    };
    expect(paymentsLive(paymentsSetupFromEnv(paynl))).toBe(false);
    expect(paymentsLive(paymentsSetupFromEnv({ ...paynl, GIFT_CARD_SHOP_LIVE: 'false' }))).toBe(false);
    expect(paymentsLive(paymentsSetupFromEnv({ ...paynl, GIFT_CARD_SHOP_LIVE: 'true' }))).toBe(true);
    // PAY.'s sandbox never runs in production either (DR-171 j).
    expect(paymentsLive(paymentsSetupFromEnv({ ...paynl, GIFT_CARD_SHOP_LIVE: 'true', PAYNL_TEST_MODE: 'true' }))).toBe(
      false,
    );
    // No provider: off whatever the switch says.
    expect(paymentsLive(paymentsSetupFromEnv({ NODE_ENV: 'production', GIFT_CARD_SHOP_LIVE: 'true' }))).toBe(false);
  });
});
