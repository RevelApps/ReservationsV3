import { describe, expect, it } from 'vitest';
import { GIFT_CARD_SHOP, GiftCardShopSettings, PublicShop, UpdateGiftCardShopRequest } from './shop.ts';
import { giftCardTerms, type GiftCardTermsProduct } from './terms.ts';

// FEAT-025, register DR-174 (e): the generated terms. Every setting the
// system holds appears as a line; the web turns each key into text.

const card = (overrides: Partial<GiftCardTermsProduct> = {}): GiftCardTermsProduct => ({
  kind: 'gift_card',
  name: 'Cadeaubon',
  validityMonths: 12,
  guests: null,
  shared: false,
  ...overrides,
});
const pkg = (overrides: Partial<GiftCardTermsProduct> = {}): GiftCardTermsProduct => ({
  kind: 'package',
  name: 'Chef’s menu',
  validityMonths: 12,
  guests: 2,
  shared: false,
  ...overrides,
});
const keys = (lines: ReturnType<typeof giftCardTerms>) => lines.map((line) => line.key);

describe('giftCardTerms (DR-174 e)', () => {
  it('an online gift card of one location: validity, where, partial use, e-mail and the withdrawal period, in that order', () => {
    const lines = giftCardTerms({ products: [card()], restaurant: 'De Haven', online: true });
    expect(lines).toEqual([
      { key: 'validity', params: { count: 12 } },
      { key: 'whereHere', params: { restaurant: 'De Haven' } },
      { key: 'partial', params: {} },
      { key: 'email', params: {} },
      { key: 'withdrawal', params: { days: GIFT_CARD_SHOP.withdrawalDays } },
    ]);
    expect(GIFT_CARD_SHOP.withdrawalDays).toBe(14);
  });

  it('a card sold at the counter has no e-mail and no withdrawal line', () => {
    const lines = giftCardTerms({ products: [card()], restaurant: 'De Haven', online: false });
    expect(keys(lines)).toEqual(['validity', 'whereHere', 'partial']);
  });

  it('no end date is said as such', () => {
    expect(giftCardTerms({ products: [card({ validityMonths: null })], restaurant: 'X', online: false })[0]).toEqual({
      key: 'validityNone',
      params: {},
    });
  });

  it('products with different validity get one line each, naming the product', () => {
    const lines = giftCardTerms({
      products: [
        card({ validityMonths: 24 }),
        pkg({ validityMonths: 6 }),
        card({ name: 'Altijd', validityMonths: null }),
      ],
      restaurant: 'X',
      online: false,
    });
    expect(lines.slice(0, 3)).toEqual([
      { key: 'validityProduct', params: { name: 'Cadeaubon', count: 24 } },
      { key: 'validityProduct', params: { name: 'Chef’s menu', count: 6 } },
      { key: 'validityNoneProduct', params: { name: 'Altijd' } },
    ]);
  });

  it('a shared product is valid in every location; a mix names the shared ones', () => {
    expect(keys(giftCardTerms({ products: [card({ shared: true })], restaurant: 'X', online: false }))).toContain(
      'whereAll',
    );
    const mixed = giftCardTerms({
      products: [card(), card({ name: 'Overal', shared: true }), pkg({ name: 'Proeverij', shared: true })],
      restaurant: 'De Haven',
      online: false,
    });
    expect(mixed.find((line) => line.key === 'whereMixed')).toEqual({
      key: 'whereMixed',
      params: { restaurant: 'De Haven', names: 'Overal, Proeverij' },
    });
    expect(keys(mixed)).not.toContain('whereHere');
    expect(keys(mixed)).not.toContain('whereAll');
  });

  it('a package: booked in advance, for how many guests; no partial-use line when only packages are sold', () => {
    const lines = giftCardTerms({ products: [pkg({ guests: 4 })], restaurant: 'X', online: true });
    expect(lines).toContainEqual({ key: 'package', params: { name: 'Chef’s menu', count: 4 } });
    expect(keys(lines)).not.toContain('partial');
    expect(
      giftCardTerms({ products: [pkg({ guests: null })], restaurant: 'X', online: false }).map((l) => l.key),
    ).toContain('packageNoGuests');
  });

  it('a mix of gift cards and packages has the partial-use line and one line per package', () => {
    const lines = giftCardTerms({
      products: [card(), pkg(), pkg({ name: 'Brunch', guests: 2 })],
      restaurant: 'X',
      online: false,
    });
    expect(keys(lines)).toEqual(['validity', 'whereHere', 'partial', 'package', 'package']);
  });

  it('no products, no terms', () => {
    expect(giftCardTerms({ products: [], restaurant: 'X', online: true })).toEqual([]);
  });
});

describe('the location’s own terms text (DR-174 e)', () => {
  it('is at most 2000 characters, may be null, and left out of an update means unchanged', () => {
    expect(GIFT_CARD_SHOP.termsExtraMax).toBe(2000);
    expect(UpdateGiftCardShopRequest.parse({ enabled: true, version: 1 })).toEqual({ enabled: true, version: 1 });
    expect(UpdateGiftCardShopRequest.parse({ enabled: true, version: 1, termsExtra: null }).termsExtra).toBeNull();
    expect(UpdateGiftCardShopRequest.parse({ enabled: true, version: 1, termsExtra: 'x'.repeat(2000) })).toBeTruthy();
    expect(
      UpdateGiftCardShopRequest.safeParse({ enabled: true, version: 1, termsExtra: 'x'.repeat(2001) }).success,
    ).toBe(false);
    expect(Object.keys(GiftCardShopSettings.shape)).toContain('termsExtra');
    expect(Object.keys(PublicShop.shape)).toContain('termsExtra');
  });
});
