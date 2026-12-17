import { Module } from '@nestjs/common';
import { encryptionKeyFromEnv } from '@guestit/backend';
import { GiftCardsModule } from '../gift-cards/gift-cards.module';
import { PaymentsModule } from '../payments/payments.module';
import { PublicBookingModule } from '../public-booking/public-booking.module';
import { PaymentExchangeGuard, PublicBookingGuard, PublicScopeResolver } from '../public-booking/public-scope';
import { OrderTokens } from './order-tokens';
import {
  AdminPaymentSettingsController,
  GiftCardRefundController,
  GiftCardShopSettingsController,
  PaymentExchangeController,
  PublicShopController,
} from './shop.controller';
import { GiftCardShopService } from './shop.service';

/**
 * The online shop of gift cards and packages (FEAT-025 P2; ADR 0020
 * "Payments adapter", Proposed). Issues through the gift card module's one
 * issue path, pays through the payments port, and shares the public routes'
 * limits and captcha. The order token is sealed under ENCRYPTION_KEY; without
 * it the shop stays closed.
 */
@Module({
  imports: [GiftCardsModule, PaymentsModule, PublicBookingModule],
  controllers: [
    PublicShopController,
    PaymentExchangeController,
    GiftCardShopSettingsController,
    GiftCardRefundController,
    AdminPaymentSettingsController,
  ],
  providers: [
    GiftCardShopService,
    PublicScopeResolver,
    PublicBookingGuard,
    PaymentExchangeGuard,
    {
      provide: OrderTokens,
      useFactory: (): OrderTokens | null => {
        const key = encryptionKeyFromEnv(process.env);
        return key ? new OrderTokens(key) : null;
      },
    },
  ],
  exports: [GiftCardShopService],
})
export class GiftCardShopModule {}
