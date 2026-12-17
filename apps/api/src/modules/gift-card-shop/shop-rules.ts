import { GIFT_CARD_SHOP, type GiftCardOrderStatus, type PublicGiftCardOrderStatus } from '@guestit/contracts';
import { ApiError } from '../../common/api-error';
import type { ProviderOrderStatus } from '../payments/payment-provider';

/**
 * The decisions of the online shop (FEAT-025 P2; ADR 0020), kept pure so the
 * unit tests cover them without a database.
 *
 * Order states: `open` (waiting for the payment) → `paid` (the provider said
 * paid, the card is not issued yet: only when issuing failed, e.g. the code
 * key is missing; retried) → `issued` (the card exists) → `refunded` (staff
 * refunded it). From `open` also `cancelled`, `expired` or `failed`. The
 * provider is the source of truth for money: a later "paid" issues the card
 * even from cancelled, expired or failed. An issued or refunded order never
 * changes again through a provider status.
 */

/** An open order whose provider still says open is expired this long after its own expiry (clock skew, late callbacks). */
export const ORDER_EXPIRY_GRACE_MS = 15 * 60_000;

export type SettleDecision =
  { action: 'none' } | { action: 'issue' } | { action: 'mark'; status: 'cancelled' | 'expired' | 'failed' };

export interface SettleOrder {
  status: GiftCardOrderStatus;
  giftCardId: string | null;
  expiresAt: Date;
}

/** Whether the provider needs to be asked at all: only an unfinished order without a card. */
export function needsProvider(order: SettleOrder): boolean {
  return (
    order.giftCardId === null &&
    (order.status === 'open' || order.status === 'cancelled' || order.status === 'expired' || order.status === 'failed')
  );
}

/**
 * What to do with an order, given the provider's status (null when it was not
 * asked: an order already `paid` is issued without asking again). Idempotent:
 * applying the decision and deciding again gives `none`.
 */
export function settleDecision(order: SettleOrder, provider: ProviderOrderStatus | null, now: Date): SettleDecision {
  if (order.giftCardId !== null || order.status === 'issued' || order.status === 'refunded') return { action: 'none' };
  if (order.status === 'paid') return { action: 'issue' };
  if (provider === 'paid') return { action: 'issue' };
  if (order.status !== 'open') return { action: 'none' };
  if (provider === 'cancelled' || provider === 'expired' || provider === 'failed') {
    return { action: 'mark', status: provider };
  }
  if (now.getTime() > order.expiresAt.getTime() + ORDER_EXPIRY_GRACE_MS) return { action: 'mark', status: 'expired' };
  return { action: 'none' };
}

/** The return page never says "refunded": a refunded order shows as cancelled. */
export function publicOrderStatus(status: GiftCardOrderStatus): PublicGiftCardOrderStatus {
  return status === 'refunded' ? 'cancelled' : status;
}

/**
 * The shop is open for guests only when every switch is on: a provider is
 * configured and live (production needs GIFT_CARD_SHOP_LIVE=true), the
 * location switched its shop on, codes can be issued, and the restaurant
 * takes online sales (not a read-only trial).
 */
export function shopOpen(conditions: {
  paymentsLive: boolean;
  enabled: boolean;
  codesAvailable: boolean;
  closed: boolean;
}): boolean {
  return conditions.paymentsLive && conditions.enabled && conditions.codesAvailable && !conditions.closed;
}

/** PAY. shows at most 32 characters: "Cadeaubon <restaurant>" style, in English as a neutral label. */
export function checkoutDescription(kind: 'gift_card' | 'package', restaurant: string): string {
  const label = kind === 'package' ? 'Package' : 'Gift card';
  const text = `${label} ${restaurant}`.replace(/\s+/g, ' ').trim();
  return text.length <= GIFT_CARD_SHOP.descriptionMax ? text : `${text.slice(0, GIFT_CARD_SHOP.descriptionMax - 1)}…`;
}

const REFERENCE = /^[A-Za-z0-9_-]{1,100}$/;

/**
 * The provider's order id from an exchange call: the only thing read from it.
 * PAY. sends it as `object.id` / `object.orderId` (JSON) or `order_id` / `id`
 * (form or query, older calls). Anything that is not a plain id is ignored.
 */
export function exchangeReference(body: unknown, query: unknown): string | null {
  const candidates: unknown[] = [];
  for (const source of [body, query]) {
    if (!source || typeof source !== 'object') continue;
    const record = source as Record<string, unknown>;
    const object = record.object && typeof record.object === 'object' ? (record.object as Record<string, unknown>) : {};
    candidates.push(object.id, object.orderId, record.id, record.orderId, record.order_id);
  }
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && REFERENCE.test(candidate)) return candidate;
  }
  return null;
}

export interface RefundFacts {
  /** The card came from an order of the shop. */
  online: boolean;
  /** The order was sold by the caller's location (the refund is the selling location's). */
  soldHere: boolean;
  orderStatus: GiftCardOrderStatus;
  cardStatus: string;
  initialCents: number;
  balanceCents: number;
  /** Redemptions or reversals in the card's ledger. */
  redemptions: number;
  /** A booking holds a reservation of the card's balance. */
  reserved: boolean;
  /** When the order was paid (the purchase). */
  paidAt: Date;
  now: Date;
}

/**
 * Whether a card bought online may be refunded (FEAT-025 P2): active, unused
 * (balance equal to its value, no redemption, not reserved for a booking), of
 * an issued order, within the withdrawal period of 14 days from the purchase.
 * Throws the 409 the screen explains; returns when allowed.
 */
export function checkRefund(facts: RefundFacts): void {
  if (!facts.online || !facts.soldHere) {
    throw conflict('GIFT_CARD_NOT_ONLINE', 'Only a card bought in the online shop of this location can be refunded.');
  }
  // A refunded order's card is cancelled: either way the card is no longer active.
  if (facts.orderStatus !== 'issued' || facts.cardStatus !== 'active') {
    throw conflict('GIFT_CARD_NOT_ACTIVE', 'This card is not active.');
  }
  if (facts.redemptions > 0 || facts.reserved || facts.balanceCents !== facts.initialCents) {
    throw conflict('GIFT_CARD_REFUND_USED', 'This card has been used, so it cannot be refunded online.');
  }
  const deadline = facts.paidAt.getTime() + GIFT_CARD_SHOP.withdrawalDays * 24 * 60 * 60_000;
  if (facts.now.getTime() > deadline) {
    throw conflict('GIFT_CARD_REFUND_PERIOD_OVER', 'The withdrawal period of this card is over.');
  }
}

function conflict(code: string, message: string): ApiError {
  return ApiError.conflict(code, message);
}

/** The return page of an order on the public site (the web step serves it); the token is the only key. */
export function orderReturnUrl(publicBaseUrl: string, slug: string, token: string): string {
  return `${publicBaseUrl.replace(/\/+$/, '')}/shop/${slug}/order/${token}`;
}

/** The public shop page of a location. */
export function shopPageUrl(publicBaseUrl: string, slug: string): string {
  return `${publicBaseUrl.replace(/\/+$/, '')}/shop/${slug}`;
}

/** PAY.'s exchange call goes to the api behind the public address (as the voucher QR). */
export function payNlExchangeUrl(publicBaseUrl: string): string {
  return `${publicBaseUrl.replace(/\/+$/, '')}/api/public/payments/paynl/exchange`;
}

/** The location's own terms text as stored (DR-174 e): trimmed; empty or only spaces = none (null). */
export function termsExtraOf(text: string | null): string | null {
  const trimmed = text?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}
