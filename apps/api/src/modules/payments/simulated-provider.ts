import { randomBytes } from 'node:crypto';
import {
  type Checkout,
  type CheckoutRequest,
  PaymentProvider,
  type ProviderOrderStatus,
  type RefundResult,
} from './payment-provider';

/**
 * The simulated provider (FEAT-025 P2; ADR 0020): for development, tests and
 * demonstrations. It never takes money and never leaves the process. The
 * "checkout" is our own return page with `?simulated=1`, where the guest
 * chooses paid or cancelled (`POST …/orders/:orderToken/simulate`); the
 * outcome is kept in memory, so after a restart an unfinished simulated order
 * stays open until it expires. Refused when NODE_ENV=production, here as well
 * as in the configuration.
 */
export class SimulatedPaymentProvider extends PaymentProvider {
  readonly name = 'simulated' as const;
  private readonly outcomes = new Map<string, ProviderOrderStatus>();

  constructor(env: { NODE_ENV?: string | undefined } = process.env) {
    super();
    if (env.NODE_ENV === 'production') throw new Error('PAYMENTS_PROVIDER=simulated is not allowed in production');
  }

  createCheckout(request: CheckoutRequest): Promise<Checkout> {
    const providerOrderId = `sim_${randomBytes(12).toString('hex')}`;
    this.outcomes.set(providerOrderId, 'open');
    const separator = request.returnUrl.includes('?') ? '&' : '?';
    return Promise.resolve({
      providerOrderId,
      providerPaymentId: null,
      redirectUrl: `${request.returnUrl}${separator}simulated=1`,
      status: 'open',
    });
  }

  status(providerOrderId: string): Promise<ProviderOrderStatus> {
    return Promise.resolve(this.outcomes.get(providerOrderId) ?? 'open');
  }

  /** The guest's choice on the simulated checkout. */
  settle(providerOrderId: string, outcome: 'paid' | 'cancelled'): void {
    this.outcomes.set(providerOrderId, outcome);
  }

  /** Nothing was taken, so there is always something to "refund". */
  refund(): Promise<RefundResult> {
    return Promise.resolve({ status: 'refunded' });
  }
}
