import { describe, expect, it } from 'vitest';
import type { ApiError } from '../../common/api-error';
import { saleValue, type SaleProduct } from '../gift-cards/gift-card-rules';
import {
  checkoutDescription,
  checkRefund,
  exchangeReference,
  needsProvider,
  ORDER_EXPIRY_GRACE_MS,
  orderReturnUrl,
  payNlExchangeUrl,
  publicOrderStatus,
  type RefundFacts,
  settleDecision,
  type SettleOrder,
  shopOpen,
  shopPageUrl,
  termsExtraOf,
} from './shop-rules';

const NOW = new Date('2026-12-11T12:00:00Z');
const open = (overrides: Partial<SettleOrder> = {}): SettleOrder => ({
  status: 'open',
  giftCardId: null,
  expiresAt: new Date(NOW.getTime() + 30 * 60_000),
  ...overrides,
});

function codeOf(work: () => unknown): string {
  try {
    work();
  } catch (error) {
    return (error as ApiError).code;
  }
  return 'none';
}

describe('the amount is computed by the server (FEAT-025 P2)', () => {
  const card: SaleProduct = {
    kind: 'gift_card',
    amountsCents: [2500, 5000],
    customMinCents: 1000,
    customMaxCents: 20000,
    priceCents: null,
  };
  const fixedOnly: SaleProduct = { ...card, customMinCents: null, customMaxCents: null };
  const pack: SaleProduct = {
    kind: 'package',
    amountsCents: [],
    customMinCents: null,
    customMaxCents: null,
    priceCents: 8950,
  };

  it('takes a fixed amount or one within the free range, nothing else', () => {
    expect(saleValue(card, 2500)).toBe(2500);
    expect(saleValue(card, 1234)).toBe(1234);
    expect(codeOf(() => saleValue(card, 999))).toBe('GIFT_CARD_AMOUNT_NOT_OFFERED');
    expect(codeOf(() => saleValue(card, 20001))).toBe('GIFT_CARD_AMOUNT_NOT_OFFERED');
    expect(codeOf(() => saleValue(fixedOnly, 3000))).toBe('GIFT_CARD_AMOUNT_NOT_OFFERED');
    expect(codeOf(() => saleValue(card, undefined))).toBe('VALIDATION_FAILED');
  });

  it('a package costs its price: a tampered amount is refused, a missing one takes the price', () => {
    expect(saleValue(pack, undefined)).toBe(8950);
    expect(saleValue(pack, 8950)).toBe(8950);
    expect(codeOf(() => saleValue(pack, 1))).toBe('GIFT_CARD_AMOUNT_NOT_OFFERED');
  });
});

describe('settling an order: issue exactly once (FEAT-025 P2)', () => {
  it('issues when the provider reports paid, from open and also after a local cancel, expiry or failure', () => {
    expect(settleDecision(open(), 'paid', NOW)).toEqual({ action: 'issue' });
    for (const status of ['cancelled', 'expired', 'failed'] as const) {
      expect(settleDecision(open({ status }), 'paid', NOW)).toEqual({ action: 'issue' });
    }
  });

  it('an order already paid (the card could not be issued then) is issued without asking again', () => {
    expect(settleDecision(open({ status: 'paid' }), null, NOW)).toEqual({ action: 'issue' });
    expect(needsProvider(open({ status: 'paid' }))).toBe(false);
  });

  it('never acts on an issued or refunded order, or one that has a card: repeats are harmless', () => {
    for (const reported of ['paid', 'cancelled', 'expired', 'failed', 'open', null] as const) {
      expect(settleDecision(open({ status: 'issued', giftCardId: 'c' }), reported, NOW)).toEqual({ action: 'none' });
      expect(settleDecision(open({ status: 'refunded', giftCardId: 'c' }), reported, NOW)).toEqual({ action: 'none' });
      expect(settleDecision(open({ giftCardId: 'c' }), reported, NOW)).toEqual({ action: 'none' });
    }
    expect(needsProvider(open({ status: 'issued', giftCardId: 'c' }))).toBe(false);
  });

  it('closes an open order the provider closed; a closed order stays closed unless paid', () => {
    expect(settleDecision(open(), 'cancelled', NOW)).toEqual({ action: 'mark', status: 'cancelled' });
    expect(settleDecision(open(), 'expired', NOW)).toEqual({ action: 'mark', status: 'expired' });
    expect(settleDecision(open(), 'failed', NOW)).toEqual({ action: 'mark', status: 'failed' });
    expect(settleDecision(open({ status: 'cancelled' }), 'expired', NOW)).toEqual({ action: 'none' });
  });

  it('expires an open order only after its expiry plus the grace period', () => {
    const expiresAt = new Date(NOW.getTime() - ORDER_EXPIRY_GRACE_MS);
    expect(settleDecision(open({ expiresAt }), 'open', NOW)).toEqual({ action: 'none' });
    const later = new Date(NOW.getTime() + 1);
    expect(settleDecision(open({ expiresAt }), 'open', later)).toEqual({ action: 'mark', status: 'expired' });
    expect(settleDecision(open(), 'open', NOW)).toEqual({ action: 'none' });
  });

  it('applying a decision and deciding again gives nothing to do (idempotent)', () => {
    const issued = open({ status: 'issued', giftCardId: 'card' });
    expect(settleDecision(issued, 'paid', NOW)).toEqual({ action: 'none' });
    const cancelled = open({ status: 'cancelled' });
    expect(settleDecision(cancelled, 'cancelled', NOW)).toEqual({ action: 'none' });
  });
});

describe('the exchange call: only an order id is read (FEAT-025 P2)', () => {
  it('reads the id from a JSON object, a form or the query', () => {
    expect(exchangeReference({ object: { id: 'abc-123' } }, {})).toBe('abc-123');
    expect(exchangeReference({ object: { orderId: '51234567890X1a2b' } }, {})).toBe('51234567890X1a2b');
    expect(exchangeReference({ order_id: '5123' }, {})).toBe('5123');
    expect(exchangeReference({}, { id: 'q-1' })).toBe('q-1');
    expect(exchangeReference({ orderId: 'o_1' }, undefined)).toBe('o_1');
  });

  it('ignores anything that is not a plain id', () => {
    expect(exchangeReference({}, {})).toBeNull();
    expect(exchangeReference(null, null)).toBeNull();
    expect(exchangeReference({ id: "x' OR 1=1" }, {})).toBeNull();
    expect(exchangeReference({ id: 'a'.repeat(101) }, {})).toBeNull();
    expect(exchangeReference({ id: 42 }, {})).toBeNull();
    expect(exchangeReference({ object: 'id' }, {})).toBeNull();
  });
});

describe('the shop is off unless every switch is on (FEAT-025 P2; ADR 0020)', () => {
  const on = { paymentsLive: true, enabled: true, codesAvailable: true, closed: false };
  it('opens only with all four', () => {
    expect(shopOpen(on)).toBe(true);
    expect(shopOpen({ ...on, paymentsLive: false })).toBe(false);
    expect(shopOpen({ ...on, enabled: false })).toBe(false);
    expect(shopOpen({ ...on, codesAvailable: false })).toBe(false);
    expect(shopOpen({ ...on, closed: true })).toBe(false);
  });

  it('the return page shows a refunded order as cancelled', () => {
    expect(publicOrderStatus('refunded')).toBe('cancelled');
    expect(publicOrderStatus('issued')).toBe('issued');
    expect(publicOrderStatus('open')).toBe('open');
  });
});

describe('the refund of a card bought online (FEAT-025 P2)', () => {
  const facts: RefundFacts = {
    online: true,
    soldHere: true,
    orderStatus: 'issued',
    cardStatus: 'active',
    initialCents: 5000,
    balanceCents: 5000,
    redemptions: 0,
    reserved: false,
    paidAt: new Date('2026-12-01T12:00:00Z'),
    now: new Date('2026-12-15T12:00:00Z'),
  };

  it('allows an unused, active card within 14 days of the purchase', () => {
    expect(codeOf(() => checkRefund(facts))).toBe('none');
  });

  it('refuses a card not bought online or sold at another location', () => {
    expect(codeOf(() => checkRefund({ ...facts, online: false }))).toBe('GIFT_CARD_NOT_ONLINE');
    expect(codeOf(() => checkRefund({ ...facts, soldHere: false }))).toBe('GIFT_CARD_NOT_ONLINE');
  });

  it('refuses a card that is not active, or already refunded', () => {
    expect(codeOf(() => checkRefund({ ...facts, cardStatus: 'cancelled' }))).toBe('GIFT_CARD_NOT_ACTIVE');
    expect(codeOf(() => checkRefund({ ...facts, orderStatus: 'refunded' }))).toBe('GIFT_CARD_NOT_ACTIVE');
  });

  it('refuses a used card: a redemption, a reservation or a lower balance', () => {
    expect(codeOf(() => checkRefund({ ...facts, redemptions: 1 }))).toBe('GIFT_CARD_REFUND_USED');
    expect(codeOf(() => checkRefund({ ...facts, reserved: true }))).toBe('GIFT_CARD_REFUND_USED');
    expect(codeOf(() => checkRefund({ ...facts, balanceCents: 4999 }))).toBe('GIFT_CARD_REFUND_USED');
  });

  it('refuses after the withdrawal period of 14 days', () => {
    const justIn = new Date(facts.paidAt.getTime() + 14 * 24 * 60 * 60_000);
    expect(codeOf(() => checkRefund({ ...facts, now: justIn }))).toBe('none');
    const over = new Date(justIn.getTime() + 1);
    expect(codeOf(() => checkRefund({ ...facts, now: over }))).toBe('GIFT_CARD_REFUND_PERIOD_OVER');
  });
});

describe('checkout texts and addresses', () => {
  it('keeps the description within 32 characters', () => {
    expect(checkoutDescription('gift_card', 'De Gouden Leeuw')).toBe('Gift card De Gouden Leeuw');
    const long = checkoutDescription('package', 'Restaurant With A Very Long Name Indeed');
    expect(long.length).toBeLessThanOrEqual(32);
    expect(long.endsWith('…')).toBe(true);
  });

  it('builds the return page, the shop page and the exchange address from the public address', () => {
    const token = 'a'.repeat(43);
    expect(orderReturnUrl('https://book.example.com/', 'de-leeuw', token)).toBe(
      `https://book.example.com/shop/de-leeuw/order/${token}`,
    );
    expect(shopPageUrl('https://book.example.com', 'de-leeuw')).toBe('https://book.example.com/shop/de-leeuw');
    expect(payNlExchangeUrl('https://book.example.com//')).toBe(
      'https://book.example.com/api/public/payments/paynl/exchange',
    );
  });
});

describe('the location’s own terms text (DR-174 e)', () => {
  it('is stored trimmed; empty, only spaces or null means none', () => {
    expect(termsExtraOf('  Geen restitutie in contanten.\n')).toBe('Geen restitutie in contanten.');
    expect(termsExtraOf('Regel 1\nRegel 2')).toBe('Regel 1\nRegel 2');
    expect(termsExtraOf('')).toBeNull();
    expect(termsExtraOf('   \n ')).toBeNull();
    expect(termsExtraOf(null)).toBeNull();
  });
});
