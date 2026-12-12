import type { PaymentProviderName } from '@guestit/contracts';

/**
 * The payments port (FEAT-025 P2; ADR 0020 "Payments adapter", Proposed;
 * registers DR-164, DR-171 b). One adapter per provider: `simulated` (never
 * takes money; refused in production) and `paynl` (PAY.'s order API over
 * `fetch`). The rest of the system sees only this port.
 *
 * The guest pays on the provider's own page: no card number, IBAN or token
 * ever reaches Guestit. A provider's status is the only proof of payment; an
 * incoming callback is a hint to ask for it.
 */

/** The provider's view of an order, reduced to what the shop acts on. */
export type ProviderOrderStatus = 'open' | 'paid' | 'cancelled' | 'expired' | 'failed';

export interface CheckoutRequest {
  /** Our reference for the order (sent to the provider, echoed in its admin). */
  reference: string;
  amountCents: number;
  currency: string;
  /** Shown to the guest on the checkout; PAY. accepts at most 32 characters. */
  description: string;
  /** Where the provider sends the guest after paying or cancelling. */
  returnUrl: string;
  /** Where the provider reports a status change (server to server). */
  exchangeUrl: string;
  /** The checkout cannot be paid after this moment. */
  expiresAt: Date;
  /**
   * The selling location's own merchant account at the provider (PAY.: its
   * sales location `SL-…`, DR-171 j); null = the platform's default. Other
   * providers ignore it.
   */
  salesLocationId?: string | null;
}

export interface Checkout {
  /** The provider's id of the checkout, used to ask for its status. */
  providerOrderId: string;
  /** A second reference of the provider (PAY.'s `orderId`), when it gives one. */
  providerPaymentId: string | null;
  /** The provider's checkout page. */
  redirectUrl: string;
  status: ProviderOrderStatus;
}

/** What a refund needs: the ids stored at checkout and the amount of the order. */
export interface RefundRequest {
  providerOrderId: string;
  /** The provider's second reference (PAY.'s `orderId`, which its refund API accepts); null when it gave none. */
  providerPaymentId: string | null;
  amountCents: number;
  currency: string;
  /** Shown in the provider's admin; never personal data. */
  description: string;
}

export type RefundResult =
  /** The provider accepted the refund; the amount it reports refunded, when it says. */
  | { status: 'refunded'; amountRefundedCents?: number | null }
  /** The adapter cannot refund through the provider's API: refund in the provider's admin, then cancel the card. */
  | { status: 'not_available' }
  /** The provider asks to wait (PAY.: PAY-3000 "Refund too fast", or a rate limit); nothing was refunded. */
  | { status: 'retry_later' }
  /** The provider refused. `reason` is a safe code for the log (an HTTP status or PAY.'s `PAY-…` code), never a body. */
  | { status: 'failed'; reason?: string };

/**
 * A provider could not be reached or answered something unusable. The
 * message never carries a secret, a body or personal data.
 */
export class PaymentProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PaymentProviderError';
  }
}

export abstract class PaymentProvider {
  abstract readonly name: PaymentProviderName;
  abstract createCheckout(request: CheckoutRequest): Promise<Checkout>;
  abstract status(providerOrderId: string): Promise<ProviderOrderStatus>;
  /**
   * Throws `PaymentProviderError` when the provider could not be reached or
   * failed on its side: then the outcome is unknown, and staff check the
   * provider's admin before trying again.
   */
  abstract refund(request: RefundRequest): Promise<RefundResult>;
}
