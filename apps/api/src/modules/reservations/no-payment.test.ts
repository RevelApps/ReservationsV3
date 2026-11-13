import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Block B13 acceptance 8 (decision B19): deposits are recorded as required or
// waived; no code path charges or refunds money in V1. The reservation and
// capacity code must not reach for a payment provider or a charge/refund call.

const DIRS = ['reservations', 'capacity', 'assignments'].map((dir) => join(__dirname, '..', dir));
const MONEY = /\b(stripe|mollie|adyen|paypal|charge\s*\(|refund\s*\(|capture\s*\(|createPayment|paymentIntent)/i;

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
  });
});
