import { Module } from '@nestjs/common';
import { encryptionKeyFromEnv } from '@guestit/backend';
import { AuthorizationModule } from '../authorization/authorization.module';
import { WidgetDesignModule } from '../widget-design/widget-design.module';
import { GiftCardCodes } from './gift-card-codes';
import {
  GiftCardProductsController,
  GiftCardsController,
  ReservationGiftCardController,
  SharedGiftCardProductsController,
} from './gift-cards.controller';
import { GiftCardsService } from './gift-cards.service';

/**
 * Gift cards and packages (FEAT-025 P1; registers DR-164, DR-168). Selling
 * and looking up a code need GIFT_CARD_CODE_SECRET (≥ 32 characters, a key of
 * its own, for the lookup HMAC) and ENCRYPTION_KEY (to seal the code for the
 * voucher); without either they answer 503 GIFT_CARDS_UNAVAILABLE, and
 * reading still works.
 */
@Module({
  // Widget images are the voucher design's image store (DR-171 e).
  imports: [AuthorizationModule, WidgetDesignModule],
  controllers: [
    GiftCardProductsController,
    SharedGiftCardProductsController,
    GiftCardsController,
    ReservationGiftCardController,
  ],
  providers: [
    GiftCardsService,
    {
      provide: GiftCardCodes,
      useFactory: (): GiftCardCodes | null => {
        const secret = process.env.GIFT_CARD_CODE_SECRET;
        const key = encryptionKeyFromEnv(process.env);
        return secret && key ? new GiftCardCodes(secret, key) : null;
      },
    },
  ],
  exports: [GiftCardsService],
})
export class GiftCardsModule {}
