import type { GiftCardKind } from './gift-cards.ts';
import { GIFT_CARD_SHOP } from './shop.ts';

/**
 * The generated terms of gift cards and packages (FEAT-025; register DR-174 e).
 * Built only from what the system already holds: the validity of each
 * product, the withdrawal period for online sales, that the voucher is sent
 * by e-mail, partial use, where the card can be used, and for packages that
 * they are booked in advance and for how many guests. The location may add
 * its own text after these lines (`termsExtra`); it cannot remove them.
 *
 * The function returns locale keys with their values, never text: the web
 * formats each line from the locale files (`giftCardTerms.<key>`), in the
 * page's language. Used by the shop page, the voucher page and the preview
 * in the settings.
 */

/** What the terms need to know of one product. */
export interface GiftCardTermsProduct {
  kind: GiftCardKind;
  name: string;
  /** Months after the purchase; null = no end date. */
  validityMonths: number | null;
  /** A package's number of guests. */
  guests: number | null;
  /** Organisation-wide: valid in every location of the organisation. */
  shared: boolean;
}

export interface GiftCardTermsInput {
  products: readonly GiftCardTermsProduct[];
  /** The location that sells (or sold) the card. */
  restaurant: string;
  /** Bought in the online shop: adds the withdrawal period and the e-mail line. */
  online: boolean;
}

export type GiftCardTermKey =
  | 'validity'
  | 'validityProduct'
  | 'validityNone'
  | 'validityNoneProduct'
  | 'whereHere'
  | 'whereAll'
  | 'whereMixed'
  | 'partial'
  | 'package'
  | 'packageNoGuests'
  | 'email'
  | 'withdrawal';

/** One line of the terms: a key under `giftCardTerms.` in the locale files and its values. */
export interface GiftCardTermLine {
  key: GiftCardTermKey;
  params: Record<string, string | number>;
}

/**
 * The generated terms, in a fixed order: validity, where, partial use,
 * packages, e-mail, withdrawal. No products: no lines.
 */
export function giftCardTerms(input: GiftCardTermsInput): GiftCardTermLine[] {
  const products = input.products;
  if (products.length === 0) return [];
  const lines: GiftCardTermLine[] = [];

  // Validity: one line when every product has the same, else one per product.
  const months = new Set(products.map((p) => p.validityMonths));
  if (months.size === 1) {
    const only = products[0]!.validityMonths;
    lines.push(only === null ? { key: 'validityNone', params: {} } : { key: 'validity', params: { count: only } });
  } else {
    for (const p of products) {
      lines.push(
        p.validityMonths === null
          ? { key: 'validityNoneProduct', params: { name: p.name } }
          : { key: 'validityProduct', params: { name: p.name, count: p.validityMonths } },
      );
    }
  }

  // Where: this location, every location of the organisation, or some of each.
  const shared = products.filter((p) => p.shared);
  if (shared.length === 0) lines.push({ key: 'whereHere', params: { restaurant: input.restaurant } });
  else if (shared.length === products.length) lines.push({ key: 'whereAll', params: {} });
  else {
    lines.push({
      key: 'whereMixed',
      params: { restaurant: input.restaurant, names: shared.map((p) => p.name).join(', ') },
    });
  }

  if (products.some((p) => p.kind === 'gift_card')) lines.push({ key: 'partial', params: {} });

  for (const p of products) {
    if (p.kind !== 'package') continue;
    lines.push(
      p.guests === null
        ? { key: 'packageNoGuests', params: { name: p.name } }
        : { key: 'package', params: { name: p.name, count: p.guests } },
    );
  }

  if (input.online) {
    lines.push({ key: 'email', params: {} });
    lines.push({ key: 'withdrawal', params: { days: GIFT_CARD_SHOP.withdrawalDays } });
  }
  return lines;
}
