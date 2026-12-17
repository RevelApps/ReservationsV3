import { Module } from '@nestjs/common';
import type { Logger } from '@guestit/observability/node';
import { LOGGER } from '../../observability/observability.module';
import { PaymentProvider } from './payment-provider';
import { PAYMENTS_SETUP, paymentProviderFor, type PaymentsSetup, paymentsSetupFromEnv } from './payments.config';

/**
 * Online payments (FEAT-025 P2; ADR 0020 "Payments adapter", Proposed;
 * decision B19 is lifted for gift card sales only, once the ADR is accepted).
 * Provides the configuration and the configured adapter (`PaymentProvider`,
 * or null when payments are off). Only the gift card shop uses it.
 */
@Module({
  providers: [
    {
      provide: PAYMENTS_SETUP,
      inject: [LOGGER],
      useFactory: (logger: Logger): PaymentsSetup => {
        const setup = paymentsSetupFromEnv(process.env);
        if (setup.refused) {
          logger.error(setup.refused, { operation: 'payments.config', outcome: 'refused' });
        }
        return setup;
      },
    },
    {
      provide: PaymentProvider,
      inject: [PAYMENTS_SETUP],
      useFactory: (setup: PaymentsSetup): PaymentProvider | null => paymentProviderFor(setup),
    },
  ],
  exports: [PAYMENTS_SETUP, PaymentProvider],
})
export class PaymentsModule {}
