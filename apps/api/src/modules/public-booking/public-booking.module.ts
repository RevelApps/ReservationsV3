import { Module } from '@nestjs/common';
import { AvailabilityModule } from '../availability/availability.module';
import { CapacityModule } from '../capacity/capacity.module';
import { ExperiencesModule } from '../experiences/experiences.module';
import { ReservationsModule } from '../reservations/reservations.module';
import { WidgetDesignModule } from '../widget-design/widget-design.module';
import { MenusModule } from '../menus/menus.module';
import { ReviewsModule } from '../reviews/reviews.module';
import { GiftCardsModule } from '../gift-cards/gift-cards.module';
import {
  CAPTCHA_PROVIDER,
  captchaProviderFromEnv,
  captchaVerifierFor,
  CaptchaVerifier,
  PublicAbuseGuard,
} from './public-abuse';
import { FramePolicyController, ManageController, PublicBookingController } from './public-booking.controller';
import { PublicBookingService } from './public-booking.service';
import { PublicVoucherController } from './public-voucher.controller';
import { ManageTokenGuard, PublicBookingGuard, PublicScopeResolver, VoucherTokenGuard } from './public-scope';

/**
 * The public booking API and guest self-service (block B15). The captcha
 * provider is not chosen yet (register DR-67): by default UnconfiguredCaptcha
 * verifies nothing, so a request that triggers the abuse signals is refused
 * until one is configured. CAPTCHA_PROVIDER=test binds the test double for the
 * end-to-end tests (block B37; register DR-77); integration tests bind their own.
 */
@Module({
  imports: [
    AvailabilityModule,
    CapacityModule,
    ExperiencesModule,
    ReservationsModule,
    WidgetDesignModule,
    MenusModule,
    ReviewsModule,
    GiftCardsModule,
  ],
  controllers: [PublicBookingController, ManageController, FramePolicyController, PublicVoucherController],
  providers: [
    { provide: CAPTCHA_PROVIDER, useFactory: () => captchaProviderFromEnv() },
    {
      provide: CaptchaVerifier,
      useFactory: (provider: ReturnType<typeof captchaProviderFromEnv>) => captchaVerifierFor(provider),
      inject: [CAPTCHA_PROVIDER],
    },
    PublicAbuseGuard,
    PublicScopeResolver,
    PublicBookingGuard,
    ManageTokenGuard,
    VoucherTokenGuard,
    PublicBookingService,
  ],
  /** Self-registration (block B28a) shares the limits and the captcha. */
  exports: [PublicAbuseGuard, CaptchaVerifier, CAPTCHA_PROVIDER],
})
export class PublicBookingModule {}
