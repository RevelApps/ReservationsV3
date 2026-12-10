import { Module } from '@nestjs/common';
import { AuthorizationModule } from '../authorization/authorization.module';
import { GiftCardCodes } from './gift-card-codes';
import { GiftCardProductsController, GiftCardsController } from './gift-cards.controller';
import { GiftCardsService } from './gift-cards.service';

/**
 * Gift cards and packages (FEAT-025 P1; register DR-164). Without
 * GIFT_CARD_CODE_SECRET (≥ 32 characters, a key of its own) selling and
 * looking up a code answer 503 GIFT_CARDS_UNAVAILABLE; reading still works.
 */
@Module({
  imports: [AuthorizationModule],
  controllers: [GiftCardProductsController, GiftCardsController],
  providers: [
    GiftCardsService,
    {
      provide: GiftCardCodes,
      useFactory: (): GiftCardCodes | null => {
        const secret = process.env.GIFT_CARD_CODE_SECRET;
        return secret ? new GiftCardCodes(secret) : null;
      },
    },
  ],
  exports: [GiftCardsService],
})
export class GiftCardsModule {}
