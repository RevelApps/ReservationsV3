import { Module } from '@nestjs/common';
import { AvailabilityModule } from '../availability/availability.module';
import { CapacityModule } from '../capacity/capacity.module';
import { ExperiencesModule } from '../experiences/experiences.module';
import { ReservationsModule } from '../reservations/reservations.module';
import { WidgetDesignModule } from '../widget-design/widget-design.module';
import { MenusModule } from '../menus/menus.module';
import { ReviewsModule } from '../reviews/reviews.module';
import { GiftCardsModule } from '../gift-cards/gift-cards.module';
import { CAPTCHA_PROVIDERS, CAPTCHA_SETTINGS, CaptchaVerifier, PublicAbuseGuard } from './public-abuse';
import { FramePolicyController, ManageController, PublicBookingController } from './public-booking.controller';
import { BookingAttemptsService } from './booking-attempts.service';
import { PublicBookingService } from './public-booking.service';
import { PublicVoucherController } from './public-voucher.controller';
import { ManageTokenGuard, PublicBookingGuard, PublicScopeResolver, VoucherTokenGuard } from './public-scope';

/**
 * The public booking API and guest self-service (block B15). The captcha
 * comes from CAPTCHA_PROVIDER, checked at start (captchaFromEnv; register
 * DR-67 a, DR-77 a): `turnstile` = Cloudflare Turnstile; unset =
 * UnconfiguredCaptcha, which verifies nothing, so a request that triggers the
 * abuse signals is refused; `test` = the test double for the end-to-end tests.
 * Integration tests bind their own verifier.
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
    ...CAPTCHA_PROVIDERS,
    PublicAbuseGuard,
    PublicScopeResolver,
    PublicBookingGuard,
    ManageTokenGuard,
    VoucherTokenGuard,
    PublicBookingService,
    BookingAttemptsService,
  ],
  /** Self-registration (block B28a) shares the limits and the captcha. */
  exports: [PublicAbuseGuard, CaptchaVerifier, CAPTCHA_SETTINGS],
})
export class PublicBookingModule {}
