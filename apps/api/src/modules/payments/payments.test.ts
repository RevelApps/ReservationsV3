import { describe, expect, it } from 'vitest';
import { PaymentProviderError } from './payment-provider';
import {
  paymentProviderFor,
  paymentsLive,
  paymentsSetupFromEnv,
  paymentsTestMode,
  paynlServiceIdFor,
} from './payments.config';
import {
  type FetchLike,
  PAYNL_BASE_URL,
  PAYNL_REST_URL,
  PayNlProvider,
  payNlErrorCode,
  payNlStatus,
} from './paynl-provider';
import { SimulatedPaymentProvider } from './simulated-provider';

/** A fake `fetch`: records every call and answers what the test gives. Never reaches PAY. */
function fakeFetch(answer: { status?: number; body?: unknown; throws?: boolean }) {
  const calls: { url: string; init: RequestInit }[] = [];
  const http: FetchLike = (url, init) => {
    calls.push({ url, init });
    if (answer.throws) return Promise.reject(new Error('network down'));
    return Promise.resolve(
      new Response(JSON.stringify(answer.body ?? {}), {
        status: answer.status ?? 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  };
  return { http, calls };
}

/** Made-up values in the shapes PAY. uses; never real credentials. */
const PAYNL_ENV = {
  PAYMENTS_PROVIDER: 'paynl',
  PAYNL_TOKEN_CODE: 'AT-0096-7929',
  PAYNL_API_TOKEN: 'test-api-token',
  PAYNL_SERVICE_ID: 'SL-1234-5678',
};
const CONFIG = { tokenCode: 'AT-0096-7929', apiToken: 'test-secret-value', serviceId: 'SL-1234-5678', testMode: false };
const BASIC = `Basic ${Buffer.from('AT-0096-7929:test-secret-value').toString('base64')}`;
const REFUND = {
  providerOrderId: '01a208b8-a284-717e-8f67-bd3a5c278399',
  providerPaymentId: '51234567890X1a2b',
  amountCents: 5000,
  currency: 'EUR',
  description: 'Refund 0190a0a0-0000-7000',
};
const CHECKOUT = {
  reference: '0190a0a0-0000-7000-8000-000000000001',
  amountCents: 5000,
  currency: 'EUR',
  description: 'Gift card De Gouden Leeuw',
  returnUrl: 'https://book.example.com/shop/de-leeuw/order/token',
  exchangeUrl: 'https://book.example.com/api/public/payments/paynl/exchange',
  expiresAt: new Date('2026-12-11T13:00:00Z'),
};

describe('payments configuration (FEAT-025 P2; ADR 0020)', () => {
  it('is off when no provider is set', () => {
    expect(paymentsSetupFromEnv({})).toMatchObject({ provider: null, refused: null });
    expect(paymentProviderFor(paymentsSetupFromEnv({}))).toBeNull();
  });

  it('refuses the simulated provider in production: the shop stays off, with a reason', () => {
    const setup = paymentsSetupFromEnv({
      NODE_ENV: 'production',
      PAYMENTS_PROVIDER: 'simulated',
      GIFT_CARD_SHOP_LIVE: 'true',
    });
    expect(setup.provider).toBeNull();
    expect(setup.refused).toContain('not allowed in production');
    expect(paymentsLive(setup)).toBe(false);
    expect(paymentProviderFor(setup, { NODE_ENV: 'production' })).toBeNull();
    // The adapter refuses on its own as well.
    expect(() => new SimulatedPaymentProvider({ NODE_ENV: 'production' })).toThrow(/not allowed in production/);
  });

  it('allows the simulated provider outside production, live without a switch', () => {
    const setup = paymentsSetupFromEnv({ NODE_ENV: 'development', PAYMENTS_PROVIDER: 'simulated' });
    expect(setup).toMatchObject({ provider: 'simulated', live: true });
    expect(paymentProviderFor(setup, { NODE_ENV: 'development' })).toBeInstanceOf(SimulatedPaymentProvider);
  });

  it('in production guests can buy only with GIFT_CARD_SHOP_LIVE=true', () => {
    const base = { NODE_ENV: 'production', ...PAYNL_ENV };
    expect(paymentsLive(paymentsSetupFromEnv(base))).toBe(false);
    expect(paymentsLive(paymentsSetupFromEnv({ ...base, GIFT_CARD_SHOP_LIVE: 'yes' }))).toBe(false);
    expect(paymentsLive(paymentsSetupFromEnv({ ...base, GIFT_CARD_SHOP_LIVE: 'true' }))).toBe(true);
  });

  it('PAY. authenticates with the partner token; without it, or with a malformed code, it stays off and never names the token', () => {
    expect(paymentsSetupFromEnv(PAYNL_ENV)).toMatchObject({
      provider: 'paynl',
      refused: null,
      paynl: { tokenCode: 'AT-0096-7929', apiToken: 'test-api-token', serviceId: 'SL-1234-5678', testMode: false },
    });
    for (const env of [
      { ...PAYNL_ENV, PAYNL_TOKEN_CODE: 'nonsense' },
      { ...PAYNL_ENV, PAYNL_TOKEN_CODE: 'SL-1234-5678' },
      { ...PAYNL_ENV, PAYNL_API_TOKEN: '' },
      { ...PAYNL_ENV, PAYNL_SERVICE_ID: 'nonsense' },
      { PAYMENTS_PROVIDER: 'paynl', PAYNL_SERVICE_ID: 'SL-1234-5678' },
    ]) {
      const setup = paymentsSetupFromEnv(env);
      expect(setup.provider, JSON.stringify(env)).toBeNull();
      expect(setup.refused).toMatch(/PAYNL_/);
      expect(setup.refused).not.toContain('test-api-token');
    }
  });

  it('the default sales location is optional: a location may have its own (DR-171 j)', () => {
    const { PAYNL_SERVICE_ID: _default, ...withoutDefault } = PAYNL_ENV;
    const setup = paymentsSetupFromEnv(withoutDefault);
    expect(setup).toMatchObject({ provider: 'paynl', paynl: { serviceId: null } });
    expect(paynlServiceIdFor(setup, null)).toBeNull();
    expect(paynlServiceIdFor(setup, 'SL-2750-4193')).toBe('SL-2750-4193');
    const withDefault = paymentsSetupFromEnv(PAYNL_ENV);
    expect(paynlServiceIdFor(withDefault, null)).toBe('SL-1234-5678');
    expect(paynlServiceIdFor(withDefault, 'SL-2750-4193')).toBe('SL-2750-4193');
    // Other providers need no sales location.
    expect(paynlServiceIdFor(paymentsSetupFromEnv({ PAYMENTS_PROVIDER: 'simulated' }), null)).toBeUndefined();
  });

  it('PAYNL_TEST_MODE=true is the sandbox, refused in production; anything but true/false stops the start', () => {
    const test = paymentsSetupFromEnv({ ...PAYNL_ENV, PAYNL_TEST_MODE: 'true' });
    expect(test.paynl?.testMode).toBe(true);
    expect(paymentsTestMode(test)).toBe(true);
    expect(paymentsTestMode(paymentsSetupFromEnv({ ...PAYNL_ENV, PAYNL_TEST_MODE: 'false' }))).toBe(false);
    const production = paymentsSetupFromEnv({
      ...PAYNL_ENV,
      NODE_ENV: 'production',
      GIFT_CARD_SHOP_LIVE: 'true',
      PAYNL_TEST_MODE: 'true',
    });
    expect(production.provider).toBeNull();
    expect(production.refused).toContain('PAYNL_TEST_MODE=true is not allowed in production');
    expect(paymentsLive(production)).toBe(false);
    expect(() => paymentsSetupFromEnv({ ...PAYNL_ENV, PAYNL_TEST_MODE: 'yes' })).toThrow(/PAYNL_TEST_MODE/);
  });

  it('stops at start on an unknown provider', () => {
    expect(() => paymentsSetupFromEnv({ PAYMENTS_PROVIDER: 'stripe' })).toThrow(/unknown provider/);
  });
});

describe('the simulated provider', () => {
  it('sends the guest to our own return page and keeps the chosen outcome', async () => {
    const provider = new SimulatedPaymentProvider({ NODE_ENV: 'test' });
    const checkout = await provider.createCheckout(CHECKOUT);
    expect(checkout.redirectUrl).toBe(`${CHECKOUT.returnUrl}?simulated=1`);
    expect(await provider.status(checkout.providerOrderId)).toBe('open');
    provider.settle(checkout.providerOrderId, 'paid');
    expect(await provider.status(checkout.providerOrderId)).toBe('paid');
    expect(await provider.status('sim_unknown')).toBe('open');
    expect(await provider.refund()).toEqual({ status: 'refunded' });
  });
});

describe('PAY. adapter, with a fake fetch (FEAT-025 P2; DR-164)', () => {
  it('creates an order with Basic authentication and the documented body', async () => {
    const { http, calls } = fakeFetch({
      body: {
        id: 'ord_abc123',
        orderId: '51234567890X1a2b',
        status: { code: 20, action: 'PENDING' },
        links: {
          redirect: 'https://checkout.pay.nl/to/ord_abc123',
          status: 'https://connect.pay.nl/v1/orders/ord_abc123/status',
        },
      },
    });
    const checkout = await new PayNlProvider(CONFIG, http).createCheckout(CHECKOUT);
    expect(checkout).toEqual({
      providerOrderId: 'ord_abc123',
      providerPaymentId: '51234567890X1a2b',
      redirectUrl: 'https://checkout.pay.nl/to/ord_abc123',
      status: 'open',
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(`${PAYNL_BASE_URL}/v1/orders`);
    expect(calls[0]!.init.method).toBe('POST');
    const headers = calls[0]!.init.headers as Record<string, string>;
    // The partner token (AT code and API token); the sales location goes in the body.
    expect(headers.Authorization).toBe(BASIC);
    expect(headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({
      serviceId: 'SL-1234-5678',
      amount: { value: 5000, currency: 'EUR' },
      description: 'Gift card De Gouden Leeuw',
      reference: CHECKOUT.reference,
      returnUrl: CHECKOUT.returnUrl,
      exchangeUrl: CHECKOUT.exchangeUrl,
      expire: '2026-12-11T13:00:00.000Z',
    });
  });

  it('creates the order on the location’s own sales location when it has one, else the default (DR-171 j)', async () => {
    const answer = { body: { id: 'x', links: { redirect: 'https://checkout.pay.nl/x' } } };
    const own = fakeFetch(answer);
    await new PayNlProvider(CONFIG, own.http).createCheckout({ ...CHECKOUT, salesLocationId: 'SL-2750-4193' });
    expect((JSON.parse(own.calls[0]!.init.body as string) as { serviceId: string }).serviceId).toBe('SL-2750-4193');
    const fallback = fakeFetch(answer);
    await new PayNlProvider(CONFIG, fallback.http).createCheckout({ ...CHECKOUT, salesLocationId: null });
    expect((JSON.parse(fallback.calls[0]!.init.body as string) as { serviceId: string }).serviceId).toBe(
      'SL-1234-5678',
    );
    // Neither: nothing is sent to PAY.
    const none = fakeFetch(answer);
    await expect(
      new PayNlProvider({ ...CONFIG, serviceId: null }, none.http).createCheckout(CHECKOUT),
    ).rejects.toBeInstanceOf(PaymentProviderError);
    expect(none.calls).toHaveLength(0);
  });

  it('test mode sends integration.test (PAY.’s sandbox); live mode sends no integration block', async () => {
    const answer = { body: { id: 'x', links: { redirect: 'https://checkout.pay.nl/x' } } };
    const test = fakeFetch(answer);
    await new PayNlProvider({ ...CONFIG, testMode: true }, test.http).createCheckout(CHECKOUT);
    expect(JSON.parse(test.calls[0]!.init.body as string)).toMatchObject({ integration: { test: true } });
    const live = fakeFetch(answer);
    await new PayNlProvider(CONFIG, live.http).createCheckout(CHECKOUT);
    expect(JSON.parse(live.calls[0]!.init.body as string)).not.toHaveProperty('integration');
  });

  it('cuts the description to 32 characters', async () => {
    const { http, calls } = fakeFetch({ body: { id: 'x', links: { redirect: 'https://checkout.pay.nl/x' } } });
    await new PayNlProvider(CONFIG, http).createCheckout({ ...CHECKOUT, description: 'x'.repeat(40) });
    expect((JSON.parse(calls[0]!.init.body as string) as { description: string }).description).toHaveLength(32);
  });

  it('reads the status from the status endpoint, with our stored id', async () => {
    const { http, calls } = fakeFetch({ body: { status: { code: 100, action: 'PAID' } } });
    expect(await new PayNlProvider(CONFIG, http).status('ord_abc123')).toBe('paid');
    expect(calls[0]!.url).toBe(`${PAYNL_BASE_URL}/v1/orders/ord_abc123/status`);
    expect(calls[0]!.init.method).toBe('GET');
  });

  it('refuses an answer without an id or with a non-https checkout link', async () => {
    for (const body of [
      { links: { redirect: 'https://checkout.pay.nl/x' } },
      { id: 'x', links: { redirect: 'http://checkout.pay.nl/x' } },
      { id: 'x', links: { redirect: 'javascript:alert(1)' } },
      { id: 'x' },
    ]) {
      const { http } = fakeFetch({ body });
      await expect(new PayNlProvider(CONFIG, http).createCheckout(CHECKOUT)).rejects.toBeInstanceOf(
        PaymentProviderError,
      );
    }
  });

  it('turns HTTP errors and network failures into a provider error without the secret', async () => {
    for (const answer of [{ status: 401, body: { message: 'bad credentials' } }, { throws: true }]) {
      const { http } = fakeFetch(answer);
      const error = await new PayNlProvider(CONFIG, http).status('x').catch((e: unknown) => e);
      expect(error).toBeInstanceOf(PaymentProviderError);
      expect(String((error as Error).message)).not.toContain('test-secret-value');
    }
  });

  it('refunds through Transaction:Refund with PAY.’s order id, Basic auth and the documented body (DR-171 j)', async () => {
    const { http, calls } = fakeFetch({
      body: {
        orderId: '51234567890X1a2b',
        transactionId: 'EX-1234-1234-1234',
        amountRefunded: { value: 5000, currency: 'EUR' },
        refundedTransactions: [{ amountRefunded: { value: 5000, currency: 'EUR' } }],
      },
    });
    expect(await new PayNlProvider(CONFIG, http).refund(REFUND)).toEqual({
      status: 'refunded',
      amountRefundedCents: 5000,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(`${PAYNL_REST_URL}/v2/transactions/51234567890X1a2b/refund`);
    expect(calls[0]!.init.method).toBe('PATCH');
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(BASIC);
    expect(headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({
      amount: { value: 5000, currency: 'EUR' },
      description: 'Refund 0190a0a0-0000-7000',
    });
  });

  it('a 2xx without an amount is still refunded; the path id is encoded', async () => {
    const { http, calls } = fakeFetch({ body: {} });
    expect(await new PayNlProvider(CONFIG, http).refund({ ...REFUND, providerPaymentId: 'a/b' })).toEqual({
      status: 'refunded',
      amountRefundedCents: null,
    });
    expect(calls[0]!.url).toBe(`${PAYNL_REST_URL}/v2/transactions/a%2Fb/refund`);
  });

  it('without PAY.’s order id nothing is called: not available, refund in the PAY. admin', async () => {
    const { http, calls } = fakeFetch({ body: {} });
    expect(await new PayNlProvider(CONFIG, http).refund({ ...REFUND, providerPaymentId: null })).toEqual({
      status: 'not_available',
    });
    expect(calls).toHaveLength(0);
  });

  it('PAY-3000 "Refund too fast" and a rate limit ask to retry later', async () => {
    for (const answer of [
      {
        status: 422,
        body: { type: 'https://developer.pay.nl/docs/error-codes', code: 'PAY-3000', detail: 'Refund too fast' },
      },
      { status: 429, body: { title: 'Rate limit reached' } },
    ]) {
      const { http } = fakeFetch(answer);
      expect(await new PayNlProvider(CONFIG, http).refund(REFUND)).toEqual({ status: 'retry_later' });
    }
  });

  it('another 4xx is failed with a safe code only: the PAY- code or the HTTP status, never the body or the token', async () => {
    const cases: [number, unknown, string][] = [
      [400, { code: 'PAY-2828', detail: 'amount: Is empty', violations: [{ propertyPath: 'amount' }] }, 'PAY-2828'],
      [401, { message: 'bad credentials test-secret-value' }, 'http_401'],
      [403, { title: 'Forbidden' }, 'http_403'],
      [404, { title: 'Not found' }, 'http_404'],
      [422, { code: 'PAY-1234', detail: 'already refunded' }, 'PAY-1234'],
    ];
    for (const [status, body, reason] of cases) {
      const { http } = fakeFetch({ status, body });
      const result = await new PayNlProvider(CONFIG, http).refund(REFUND);
      expect(result, String(status)).toEqual({ status: 'failed', reason });
      expect(JSON.stringify(result)).not.toContain('test-secret-value');
    }
  });

  it('a 5xx or a network failure throws: the outcome is unknown, and the error carries no secret', async () => {
    for (const answer of [{ status: 500, body: { title: 'An internal error occurred' } }, { throws: true }]) {
      const { http } = fakeFetch(answer);
      const error = await new PayNlProvider(CONFIG, http).refund(REFUND).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(PaymentProviderError);
      expect(String((error as Error).message)).not.toContain('test-secret-value');
    }
  });

  it('keeps only a PAY- code from an error body', () => {
    expect(payNlErrorCode({ code: 'PAY-3000', detail: 'Refund too fast' })).toBe('PAY-3000');
    expect(payNlErrorCode('{"violations":[{"code":"PAY-2828"}]}')).toBe('PAY-2828');
    expect(payNlErrorCode({ detail: 'nothing here' })).toBeNull();
    expect(payNlErrorCode('')).toBeNull();
  });

  it('maps PAY. statuses by action, then by code; anything unknown stays open', () => {
    // Confirmed in PAY.'s list of statuses.
    expect(payNlStatus({ code: 20, action: 'PENDING' })).toBe('open');
    expect(payNlStatus({ code: 50, action: 'PENDING' })).toBe('open');
    expect(payNlStatus({ code: 90, action: 'PENDING' })).toBe('open');
    expect(payNlStatus({ code: 100, action: 'PAID' })).toBe('paid');
    expect(payNlStatus({ code: -80, action: 'EXPIRED' })).toBe('expired');
    expect(payNlStatus({ code: -90, action: 'CANCEL' })).toBe('cancelled');
    expect(payNlStatus({ code: -63, action: 'DENIED' })).toBe('failed');
    expect(payNlStatus({ code: -60, action: 'FAILURE' })).toBe('failed');
    // By code alone.
    expect(payNlStatus({ code: 100 })).toBe('paid');
    expect(payNlStatus({ code: '-90' })).toBe('cancelled');
    expect(payNlStatus({ code: -80 })).toBe('expired');
    // Mapped by reading, not confirmed against a live order (ADR 0020).
    expect(payNlStatus({ code: 85, action: 'VERIFY' })).toBe('open');
    expect(payNlStatus({ code: 95, action: 'AUTHORIZE' })).toBe('open');
    expect(payNlStatus({ code: -81, action: 'REFUND' })).toBe('failed');
    expect(payNlStatus({ code: -71, action: 'CHARGEBACK' })).toBe('failed');
    // Unknown: never issues, never closes.
    expect(payNlStatus({ code: 12345, action: 'SOMETHING' })).toBe('open');
    expect(payNlStatus(undefined)).toBe('open');
    expect(payNlStatus({})).toBe('open');
  });
});
