import { HttpStatus } from '@nestjs/common';
import type { PaymentProviderName } from '@guestit/contracts';
import { ApiError } from '../../common/api-error';
import type { PaymentProvider } from './payment-provider';
import { type FetchLike, PayNlProvider } from './paynl-provider';
import { SimulatedPaymentProvider } from './simulated-provider';

/**
 * Configuration of online payments (FEAT-025 P2; ADR 0020, Proposed):
 *
 * - `PAYMENTS_PROVIDER`: unset = off (no shop); `simulated` = the simulated
 *   provider, never takes money — **refused when NODE_ENV=production**: the
 *   shop stays off and the start-up log says why; `paynl` = PAY., which needs
 *   `PAYNL_SERVICE_ID` (`SL-1234-5678`) and `PAYNL_SECRET` (without them the
 *   shop stays off). Any other value stops the api at start (a typo must not
 *   silently switch payments off or on).
 * - `GIFT_CARD_SHOP_LIVE=true` lets guests buy in production. Outside
 *   production the shop needs no switch (it can only use the simulated
 *   provider or a PAY. test account there).
 *
 * `PAYNL_SECRET` is read here only and never logged or returned.
 */
export const PAYMENTS_SETUP = Symbol('PAYMENTS_SETUP');

export interface PaymentsSetup {
  provider: PaymentProviderName | null;
  /** Guests may buy: outside production always, in production only with GIFT_CARD_SHOP_LIVE=true. */
  live: boolean;
  /** Why a configured provider was not used (for the start-up log); never contains a secret. */
  refused: string | null;
  paynl: { serviceId: string; secret: string } | null;
}

const SERVICE_ID = /^SL-\d{4}-\d{4}$/;

export function paymentsSetupFromEnv(env: Record<string, string | undefined>): PaymentsSetup {
  const production = env.NODE_ENV === 'production';
  const live = !production || env.GIFT_CARD_SHOP_LIVE === 'true';
  const value = env.PAYMENTS_PROVIDER?.trim() ?? '';
  const off = (refused: string | null): PaymentsSetup => ({ provider: null, live, refused, paynl: null });
  if (value === '') return off(null);
  if (value === 'simulated') {
    if (production) return off('PAYMENTS_PROVIDER=simulated is not allowed in production; the gift card shop is off');
    return { provider: 'simulated', live, refused: null, paynl: null };
  }
  if (value === 'paynl') {
    const serviceId = env.PAYNL_SERVICE_ID?.trim() ?? '';
    const secret = env.PAYNL_SECRET ?? '';
    if (!SERVICE_ID.test(serviceId) || secret.length === 0) {
      return off(
        'PAYMENTS_PROVIDER=paynl needs PAYNL_SERVICE_ID (SL-1234-5678) and PAYNL_SECRET; the gift card shop is off',
      );
    }
    return { provider: 'paynl', live, refused: null, paynl: { serviceId, secret } };
  }
  throw new Error(`PAYMENTS_PROVIDER: unknown provider "${value}"`);
}

/** The adapter of the configured provider, or null when payments are off. */
export function paymentProviderFor(
  setup: PaymentsSetup,
  env: { NODE_ENV?: string | undefined } = process.env,
  http?: FetchLike,
): PaymentProvider | null {
  if (setup.provider === 'simulated') return new SimulatedPaymentProvider(env);
  if (setup.provider === 'paynl' && setup.paynl) return new PayNlProvider(setup.paynl, http);
  return null;
}

/** The platform can take online sales: a provider, and live (production needs GIFT_CARD_SHOP_LIVE=true). */
export function paymentsLive(setup: PaymentsSetup): boolean {
  return setup.provider !== null && setup.live;
}

export function paymentsUnavailable(): ApiError {
  return new ApiError(
    HttpStatus.SERVICE_UNAVAILABLE,
    'server',
    'PAYMENTS_UNAVAILABLE',
    'Online payments are not available.',
  );
}
