import { describe, expect, it } from 'vitest';
import { PaymentProviderError } from './payment-provider';
import { paymentProviderFor, paymentsLive, paymentsSetupFromEnv } from './payments.config';
import { type FetchLike, PAYNL_BASE_URL, PayNlProvider, payNlStatus } from './paynl-provider';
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

const CONFIG = { serviceId: 'SL-1234-5678', secret: 'test-secret-value' };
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
    const base = {
      NODE_ENV: 'production',
      PAYMENTS_PROVIDER: 'paynl',
      PAYNL_SERVICE_ID: 'SL-1234-5678',
      PAYNL_SECRET: 's',
    };
    expect(paymentsLive(paymentsSetupFromEnv(base))).toBe(false);
    expect(paymentsLive(paymentsSetupFromEnv({ ...base, GIFT_CARD_SHOP_LIVE: 'yes' }))).toBe(false);
    expect(paymentsLive(paymentsSetupFromEnv({ ...base, GIFT_CARD_SHOP_LIVE: 'true' }))).toBe(true);
  });

  it('PAY. without its keys stays off and never names the secret', () => {
    const setup = paymentsSetupFromEnv({
      PAYMENTS_PROVIDER: 'paynl',
      PAYNL_SERVICE_ID: 'nonsense',
      PAYNL_SECRET: 'top-secret',
    });
    expect(setup.provider).toBeNull();
    expect(setup.refused).not.toContain('top-secret');
    expect(paymentsSetupFromEnv({ PAYMENTS_PROVIDER: 'paynl', PAYNL_SERVICE_ID: 'SL-1234-5678' }).provider).toBeNull();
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
    expect(headers.Authorization).toBe(`Basic ${Buffer.from('SL-1234-5678:test-secret-value').toString('base64')}`);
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

  it('never calls PAY. for a refund: not available, refund in the PAY. admin (ADR 0020)', async () => {
    const { http, calls } = fakeFetch({ body: {} });
    expect(await new PayNlProvider(CONFIG, http).refund()).toEqual({ status: 'not_available' });
    expect(calls).toHaveLength(0);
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
