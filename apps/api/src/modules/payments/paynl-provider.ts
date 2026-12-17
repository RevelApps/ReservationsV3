import {
  type Checkout,
  type CheckoutRequest,
  PaymentProvider,
  PaymentProviderError,
  type ProviderOrderStatus,
  type RefundRequest,
  type RefundResult,
} from './payment-provider';

/**
 * PAY. behind the payments port (FEAT-025 P2; DR-164, DR-171 j, DR-174 g;
 * ADR 0020). Read on developer.pay.nl on 2026-12-11 and 2026-12-12:
 *
 * - `POST https://connect.pay.nl/v1/orders` creates an order (a checkout).
 *   HTTP Basic authentication with the platform's partner token: the token
 *   code (`AT-…`) as user and the API token as password; `serviceId` (the
 *   sales location, `SL-…`) is "required when authenticating with Merchant
 *   API Tokens (AT-code + Token)". Body: `serviceId`, `amount {value (cents),
 *   currency}`, `description` (≤ 32 characters), `reference`, `returnUrl`,
 *   `exchangeUrl`, `expire`, and in test mode `integration: { test: true }`
 *   (PAY.'s sandbox: no real money). Answer: `id`, `orderId`, `status {code,
 *   action}`, `links.redirect` (the checkout page), `links.status`.
 * - `GET https://connect.pay.nl/v1/orders/{id}/status` reads the status.
 * - `PATCH https://rest.pay.nl/v2/transactions/{transactionId}/refund`
 *   refunds; "You can use the EX code or the order ID". We send the `orderId`
 *   of Order:Create (stored as `provider_payment_id`), Basic authentication
 *   with the same token (PAY. lists the AT code and token for "transaction
 *   operations"). Body `amount {value, currency}`, `description`. Errors
 *   400/401/403/404/422 (`PAY-3000` "Refund too fast") and 429.
 * - The exchange call reports a change; the public documentation does not
 *   describe a signature, so the shop treats it as a hint and asks `status`.
 *
 * **Not confirmed against PAY. (ADR 0020):** that the partner token may create
 * orders on a sub-merchant's sales location, and that the refund API accepts
 * the connect `orderId`. `scripts/paynl-sandbox-check.mjs` checks both against
 * the sandbox with the product owner's credentials.
 *
 * No dependency: `fetch` (injected, so the tests use a fake one and never
 * reach PAY.). The API token is never logged or put in an error.
 */

export interface PayNlConfig {
  /** The partner token code, `AT-1234-5678`: the Basic user. */
  tokenCode: string;
  /** The API token: the Basic password. A secret. */
  apiToken: string;
  /** The platform's default sales location (`SL-1234-5678`), used when a location has none of its own. */
  serviceId: string | null;
  /** PAY.'s sandbox: `integration.test` on every order. Never in production (payments.config). */
  testMode: boolean;
}

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export const PAYNL_BASE_URL = 'https://connect.pay.nl';
export const PAYNL_REST_URL = 'https://rest.pay.nl';
const TIMEOUT_MS = 10_000;
/** PAY.'s error codes look like `PAY-3000`; only such a code is kept from an error body. */
const PAY_CODE = /\bPAY-\d{3,5}\b/;
const REFUND_TOO_FAST = 'PAY-3000';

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

/** The first `PAY-…` code in an error body, or null. Nothing else of the body is kept. */
export function payNlErrorCode(body: unknown): string | null {
  let text: string;
  try {
    text = typeof body === 'string' ? body : JSON.stringify(body);
  } catch {
    return null;
  }
  return PAY_CODE.exec(text.slice(0, 4096))?.[0] ?? null;
}

export class PayNlProvider extends PaymentProvider {
  readonly name = 'paynl' as const;

  constructor(
    private readonly config: PayNlConfig,
    private readonly http: FetchLike = (input, init) => fetch(input, init),
    private readonly urls: { connect: string; rest: string } = { connect: PAYNL_BASE_URL, rest: PAYNL_REST_URL },
  ) {
    super();
  }

  /** The sales location an order of a location goes to: its own, else the platform's default. */
  serviceIdFor(salesLocationId: string | null | undefined): string | null {
    return salesLocationId ?? this.config.serviceId;
  }

  async createCheckout(request: CheckoutRequest): Promise<Checkout> {
    const serviceId = this.serviceIdFor(request.salesLocationId);
    if (!serviceId) throw new PaymentProviderError('No PAY. sales location for this location');
    const body = await this.json(
      await this.send('POST', `${this.urls.connect}/v1/orders`, {
        serviceId,
        amount: { value: request.amountCents, currency: request.currency },
        description: request.description.slice(0, 32),
        reference: request.reference,
        returnUrl: request.returnUrl,
        exchangeUrl: request.exchangeUrl,
        expire: request.expiresAt.toISOString(),
        ...(this.config.testMode ? { integration: { test: true } } : {}),
      }),
    );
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
    const body = await this.json(
      await this.send('GET', `${this.urls.connect}/v1/orders/${encodeURIComponent(providerOrderId)}/status`),
    );
    return payNlStatus(body.status as { code?: unknown; action?: unknown } | undefined);
  }

  /**
   * Transaction:Refund with PAY.'s `orderId` of the order. Without that id
   * there is nothing PAY. documents to refund by: `not_available` (refund in
   * the PAY. admin). 2xx = refunded; `PAY-3000` or 429 = retry later; another
   * 4xx = failed with a safe code; 5xx and network failures throw (the outcome
   * is unknown).
   */
  async refund(request: RefundRequest): Promise<RefundResult> {
    const id = request.providerPaymentId;
    if (!id) return { status: 'not_available' };
    const response = await this.send(
      'PATCH',
      `${this.urls.rest}/v2/transactions/${encodeURIComponent(id)}/refund`,
      {
        amount: { value: request.amountCents, currency: request.currency },
        description: request.description.slice(0, 32),
      },
      false,
    );
    if (response.ok) {
      const body = await this.json(response).catch(() => ({}) as Record<string, unknown>);
      const refunded = (body.amountRefunded as { value?: unknown } | undefined)?.value;
      return {
        status: 'refunded',
        amountRefundedCents: typeof refunded === 'number' && Number.isInteger(refunded) ? refunded : null,
      };
    }
    if (response.status >= 500) throw new PaymentProviderError(`PAY. answered HTTP ${response.status}`);
    const code = payNlErrorCode(await response.text().catch(() => ''));
    if (code === REFUND_TOO_FAST || response.status === 429) return { status: 'retry_later' };
    return { status: 'failed', reason: code ?? `http_${response.status}` };
  }

  private authorization(): string {
    return `Basic ${Buffer.from(`${this.config.tokenCode}:${this.config.apiToken}`, 'utf8').toString('base64')}`;
  }

  /** One HTTP call. `strict`: a non-2xx answer is a provider error (orders, status). */
  private async send(
    method: 'GET' | 'POST' | 'PATCH',
    url: string,
    payload?: object,
    strict = true,
  ): Promise<Response> {
    let response: Response;
    try {
      response = await this.http(url, {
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
    if (strict && !response.ok) throw new PaymentProviderError(`PAY. answered HTTP ${response.status}`);
    return response;
  }

  private async json(response: Response): Promise<Record<string, unknown>> {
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
