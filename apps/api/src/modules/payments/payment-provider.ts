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

export type RefundResult =
  | { status: 'refunded' }
  /** The adapter cannot refund through the provider's API: refund in the provider's admin, then cancel the card. */
  | { status: 'not_available' }
  | { status: 'failed' };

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
  abstract refund(providerOrderId: string, amountCents: number): Promise<RefundResult>;
}
