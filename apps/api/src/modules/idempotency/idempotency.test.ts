import { describe, expect, it } from 'vitest';
import { loggablePath } from '../../observability/correlation.middleware';
import { requestHash } from './idempotency';

describe('the request fingerprint (block B15)', () => {
  it('ignores key order, but not values, method or path', () => {
    const a = requestHash('POST', '/x', { b: 1, a: { d: [1, 2], c: null } });
    expect(requestHash('post', '/x', { a: { c: null, d: [1, 2] }, b: 1 }).equals(a)).toBe(true);
    expect(requestHash('POST', '/x', { a: { c: null, d: [2, 1] }, b: 1 }).equals(a)).toBe(false);
    expect(requestHash('POST', '/x', { b: 2, a: { d: [1, 2], c: null } }).equals(a)).toBe(false);
    expect(requestHash('PUT', '/x', { b: 1, a: { d: [1, 2], c: null } }).equals(a)).toBe(false);
    expect(requestHash('POST', '/y', { b: 1, a: { d: [1, 2], c: null } }).equals(a)).toBe(false);
    expect(requestHash('POST', '/x', undefined).equals(requestHash('POST', '/x', null))).toBe(true);
  });
});

describe('logged paths never carry a token (block B15, FEAT-026)', () => {
  it('replaces the token and leaves other paths alone', () => {
    expect(loggablePath('/manage/AbCdEfGhIjKlMnOpQrStUv')).toBe('/manage/:token');
    expect(loggablePath('/manage/AbCdEfGhIjKlMnOpQrStUv/cancel')).toBe('/manage/:token/cancel');
    // FEAT-026 P3 part B (DR-177): the CM.com callback's secret token never reaches a log line.
    expect(loggablePath('/integrations/cm/0123456789abcdef0123456789abcdef/status')).toBe(
      '/integrations/cm/:token/status',
    );
    // FEAT-026: the unsubscribe token (e-mail link, one-click POST, the SMS opt-out page) and the click token.
    expect(loggablePath('/public/unsubscribe/AbCdEfGhIjKlMnOpQrStUv')).toBe('/public/unsubscribe/:token');
    expect(loggablePath('/api/public/unsubscribe/AbCdEfGhIjKlMnOpQrStUv')).toBe('/api/public/unsubscribe/:token');
    expect(loggablePath('/public/marketing/click/AbCdEfGhIjKlMnOpQrStUv')).toBe('/public/marketing/click/:token');
    expect(loggablePath('/public/marketing/campaigns/0192f0a0-0000-7000-8000-0000000c0001/image')).toBe(
      '/public/marketing/campaigns/0192f0a0-0000-7000-8000-0000000c0001/image',
    );
    // FEAT-025: the voucher token and the shop's order token.
    expect(loggablePath('/public/vouchers/AbCdEfGhIjKlMnOpQrStUv')).toBe('/public/vouchers/:token');
    expect(loggablePath('/public/vouchers/AbCdEfGhIjKlMnOpQrStUv/image')).toBe('/public/vouchers/:token/image');
    expect(loggablePath('/public/shop/de-haven/orders/AbCdEfGhIjKlMnOpQrStUv')).toBe(
      '/public/shop/de-haven/orders/:token',
    );
    expect(loggablePath('/public/shop/de-haven/orders/AbCdEfGhIjKlMnOpQrStUv/simulate')).toBe(
      '/public/shop/de-haven/orders/:token/simulate',
    );
    expect(loggablePath('/public/shop/de-haven/orders')).toBe('/public/shop/de-haven/orders');
    expect(loggablePath('/public/shop/de-haven')).toBe('/public/shop/de-haven');
    expect(loggablePath('/public/book/de-haven/holds')).toBe('/public/book/de-haven/holds');
    expect(loggablePath('/orgs/x/manage/y')).toBe('/orgs/x/manage/y');
  });
});
