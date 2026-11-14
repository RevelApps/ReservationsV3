import { Module } from '@nestjs/common';
import { AvailabilityModule } from '../availability/availability.module';
import { CapacityModule } from '../capacity/capacity.module';
import { ReservationsModule } from '../reservations/reservations.module';
import { CaptchaVerifier, PublicAbuseGuard, UnconfiguredCaptcha } from './public-abuse';
import { ManageController, PublicBookingController } from './public-booking.controller';
import { PublicBookingService } from './public-booking.service';
import { ManageTokenGuard, PublicBookingGuard, PublicScopeResolver } from './public-scope';

/**
 * The public booking API and guest self-service (block B15). The captcha
 * provider is not chosen yet (register DR-67): UnconfiguredCaptcha verifies
 * nothing, so a request that triggers the abuse signals is refused until one
 * is configured. Tests bind a test double.
 */
@Module({
  imports: [AvailabilityModule, CapacityModule, ReservationsModule],
  controllers: [PublicBookingController, ManageController],
  providers: [
    { provide: CaptchaVerifier, useClass: UnconfiguredCaptcha },
    PublicAbuseGuard,
    PublicScopeResolver,
    PublicBookingGuard,
    ManageTokenGuard,
    PublicBookingService,
  ],
})
export class PublicBookingModule {}
