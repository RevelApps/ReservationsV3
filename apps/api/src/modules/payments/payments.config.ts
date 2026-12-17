import { HttpStatus } from '@nestjs/common';
import { PAYNL_SERVICE_ID_PATTERN, type PaymentProviderName } from '@guestit/contracts';
import { ApiError } from '../../common/api-error';
import type { PaymentProvider } from './payment-provider';
import { type FetchLike, type PayNlConfig, PayNlProvider } from './paynl-provider';
import { SimulatedPaymentProvider } from './simulated-provider';

/**
 * Configuration of online payments (FEAT-025 P2; ADR 0020; DR-171 j):
 *
 * - `PAYMENTS_PROVIDER`: unset = off (no shop); `simulated` = the simulated
 *   provider, never takes money — **refused when NODE_ENV=production**: the
 *   shop stays off and the start-up log says why; `paynl` = PAY. Any other
 *   value stops the api at start (a typo must not silently switch payments
 *   off or on).
 * - PAY. authenticates with the platform's partner token: `PAYNL_TOKEN_CODE`
 *   (`AT-1234-5678`) and `PAYNL_API_TOKEN` (a secret); without both the shop
 *   stays off. `PAYNL_SERVICE_ID` (`SL-1234-5678`) is the default sales
 *   location, optional: a location with its own sales location (set by a
 *   Guestit Admin) does not need it; a location with neither cannot sell.
 *   A malformed value of either code keeps the shop off.
 * - `PAYNL_TEST_MODE=true` sends every order to PAY.'s sandbox
 *   (`integration.test`); **refused when NODE_ENV=production** like the
 *   simulated provider (the shop stays off). Anything but `true`, `false` or
 *   unset stops the api at start.
 * - `GIFT_CARD_SHOP_LIVE=true` lets guests buy in production. Outside
 *   production the shop needs no switch (it can only use the simulated
 *   provider or a PAY. test account there).
 *
 * `PAYNL_API_TOKEN` is read here only and never logged or returned.
 */
export const PAYMENTS_SETUP = Symbol('PAYMENTS_SETUP');

export interface PaymentsSetup {
  provider: PaymentProviderName | null;
  /** Guests may buy: outside production always, in production only with GIFT_CARD_SHOP_LIVE=true. */
  live: boolean;
  /** Why a configured provider was not used (for the start-up log); never contains a secret. */
  refused: string | null;
  paynl: PayNlConfig | null;
}

const TOKEN_CODE = /^AT-\d{4}-\d{4}$/;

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
    const testValue = env.PAYNL_TEST_MODE?.trim() ?? '';
    if (!['', 'true', 'false'].includes(testValue)) {
      throw new Error('PAYNL_TEST_MODE: use true or false');
    }
    const testMode = testValue === 'true';
    if (testMode && production) {
      return off('PAYNL_TEST_MODE=true is not allowed in production; the gift card shop is off');
    }
    const tokenCode = env.PAYNL_TOKEN_CODE?.trim() ?? '';
    const apiToken = env.PAYNL_API_TOKEN ?? '';
    const serviceId = env.PAYNL_SERVICE_ID?.trim() ?? '';
    if (!TOKEN_CODE.test(tokenCode) || apiToken.length === 0) {
      return off(
        'PAYMENTS_PROVIDER=paynl needs PAYNL_TOKEN_CODE (AT-1234-5678) and PAYNL_API_TOKEN; the gift card shop is off',
      );
    }
    if (serviceId !== '' && !PAYNL_SERVICE_ID_PATTERN.test(serviceId)) {
      return off('PAYNL_SERVICE_ID must look like SL-1234-5678; the gift card shop is off');
    }
    return {
      provider: 'paynl',
      live,
      refused: null,
      paynl: { tokenCode, apiToken, serviceId: serviceId || null, testMode },
    };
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

/**
 * Where a location's PAY. orders go (DR-171 j): its own sales location, else
 * the platform's default; null = nowhere, so that location cannot sell. Every
 * other provider needs no sales location (`undefined`).
 */
export function paynlServiceIdFor(setup: PaymentsSetup, own: string | null | undefined): string | null | undefined {
  if (setup.provider !== 'paynl') return undefined;
  return own ?? setup.paynl?.serviceId ?? null;
}

/** PAY.'s sandbox is in use (never in production). */
export function paymentsTestMode(setup: PaymentsSetup): boolean {
  return setup.provider === 'paynl' && setup.paynl?.testMode === true;
}

export function paymentsUnavailable(): ApiError {
  return new ApiError(
    HttpStatus.SERVICE_UNAVAILABLE,
    'server',
    'PAYMENTS_UNAVAILABLE',
    'Online payments are not available.',
  );
}
