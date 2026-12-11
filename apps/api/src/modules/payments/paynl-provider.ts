import {
  type Checkout,
  type CheckoutRequest,
  PaymentProvider,
  PaymentProviderError,
  type ProviderOrderStatus,
  type RefundResult,
} from './payment-provider';

/**
 * PAY. (connect.pay.nl) behind the payments port (FEAT-025 P2; DR-164; ADR
 * 0020, Proposed). Read on developer.pay.nl on 2026-12-11:
 *
 * - `POST https://connect.pay.nl/v1/orders` creates an order (a checkout).
 *   HTTP Basic authentication with the sales location id (`SL-…`) as user and
 *   its secret as password. Body: `serviceId`, `amount {value (cents),
 *   currency}`, `description` (≤ 32 characters), `reference`, `returnUrl`,
 *   `exchangeUrl`, `expire`. Answer: `id`, `orderId`, `status {code, action}`,
 *   `links.redirect` (the checkout page), `links.status`.
 * - `GET https://connect.pay.nl/v1/orders/{id}/status` reads the status.
 * - The exchange call reports a change; the public documentation does not
 *   describe a signature, so the shop treats it as a hint and asks `status`.
 * - Refunds: PAY. documents them in its older refund API; no endpoint
 *   description was found that we could rely on, so `refund` answers
 *   `not_available` — refund in the PAY. admin, then cancel the card (ADR
 *   0020). Nothing is guessed.
 *
 * No dependency: `fetch` (injected, so the tests use a fake one and never
 * reach PAY.). The secret is never logged or put in an error.
 */

export interface PayNlConfig {
  /** The sales location id, `SL-1234-5678`: the Basic user and the `serviceId`. */
  serviceId: string;
  /** The sales location's secret: the Basic password. */
  secret: string;
}

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export const PAYNL_BASE_URL = 'https://connect.pay.nl';
const TIMEOUT_MS = 10_000;

/**
 * PAY.'s order status, reduced to the shop's five. By the `action` word
 * first, the numeric `code` as the fallback. Confirmed in PAY.'s list of
 * statuses: 20 PENDING, 50 PENDING, 90 PENDING, 100 PAID, -80 EXPIRED, -90
 * CANCEL, -63 DENIED, -60 FAILURE. Mapped by reading, not confirmed against a
 * live order (ADR 0020 lists them): 85 VERIFY and 95 AUTHORIZE stay `open`
 * (no money captured yet); -81/-82 refund and -71 chargeback are `failed` for
 * an order that was never issued. Anything unknown stays `open`: it neither
 * issues nor closes an order, and the order's own expiry ends it.
 */
export function payNlStatus(status: { code?: unknown; action?: unknown } | null | undefined): ProviderOrderStatus {
  const action = typeof status?.action === 'string' ? status.action.trim().toUpperCase() : '';
  switch (action) {
    case 'PAID':
      return 'paid';
    case 'CANCEL':
    case 'CANCELLED':
    case 'CANCELED':
      return 'cancelled';
    case 'EXPIRED':
      return 'expired';
    case 'DENIED':
    case 'FAILURE':
    case 'FAILED':
    case 'REFUND':
    case 'PARTIAL_REFUND':
    case 'CHARGEBACK':
      return 'failed';
    case 'PENDING':
    case 'VERIFY':
    case 'AUTHORIZE':
      return 'open';
  }
  const code = typeof status?.code === 'number' ? status.code : Number(status?.code);
  if (code === 100) return 'paid';
  if (code === -90) return 'cancelled';
  if (code === -80) return 'expired';
  if ([-60, -63, -71, -81, -82].includes(code)) return 'failed';
  return 'open';
}

export class PayNlProvider extends PaymentProvider {
  readonly name = 'paynl' as const;

  constructor(
    private readonly config: PayNlConfig,
    private readonly http: FetchLike = (input, init) => fetch(input, init),
    private readonly baseUrl: string = PAYNL_BASE_URL,
  ) {
    super();
  }

  async createCheckout(request: CheckoutRequest): Promise<Checkout> {
    const body = await this.call('POST', '/v1/orders', {
      serviceId: this.config.serviceId,
      amount: { value: request.amountCents, currency: request.currency },
      description: request.description.slice(0, 32),
      reference: request.reference,
      returnUrl: request.returnUrl,
      exchangeUrl: request.exchangeUrl,
      expire: request.expiresAt.toISOString(),
    });
    const id = text(body.id);
    const link: unknown = (body.links as Record<string, unknown> | undefined)?.redirect;
    const redirect = typeof link === 'string' && link.length <= 2048 ? link : null;
    if (!id || !redirect || !redirect.startsWith('https://')) {
      throw new PaymentProviderError('PAY. answered an order without an id or a checkout link');
    }
    return {
      providerOrderId: id,
      providerPaymentId: text(body.orderId),
      redirectUrl: redirect,
      status: payNlStatus(body.status as { code?: unknown; action?: unknown } | undefined),
    };
  }

  async status(providerOrderId: string): Promise<ProviderOrderStatus> {
    const body = await this.call('GET', `/v1/orders/${encodeURIComponent(providerOrderId)}/status`);
    return payNlStatus(body.status as { code?: unknown; action?: unknown } | undefined);
  }

  /** See the module comment: no reliable refund endpoint description, so nothing is called. */
  refund(): Promise<RefundResult> {
    return Promise.resolve({ status: 'not_available' });
  }

  private authorization(): string {
    return `Basic ${Buffer.from(`${this.config.serviceId}:${this.config.secret}`, 'utf8').toString('base64')}`;
  }

  private async call(method: 'GET' | 'POST', path: string, payload?: object): Promise<Record<string, unknown>> {
    let response: Response;
    try {
      response = await this.http(`${this.baseUrl}${path}`, {
        method,
        headers: {
          Authorization: this.authorization(),
          Accept: 'application/json',
          ...(payload ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(payload ? { body: JSON.stringify(payload) } : {}),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new PaymentProviderError('PAY. could not be reached');
    }
    if (!response.ok) throw new PaymentProviderError(`PAY. answered HTTP ${response.status}`);
    try {
      const body: unknown = await response.json();
      if (!body || typeof body !== 'object') throw new Error('not an object');
      return body as Record<string, unknown>;
    } catch {
      throw new PaymentProviderError('PAY. answered something that is not a JSON object');
    }
  }
}

function text(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= 100 ? trimmed : null;
}
