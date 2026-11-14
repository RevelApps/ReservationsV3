import { Module } from '@nestjs/common';
import { AvailabilityCache } from './availability-cache';
import { AvailabilityController } from './availability.controller';
import { AvailabilityService } from './availability.service';

/**
 * Availability (block B14; CAP-006). Read-only: bookable times and day status
 * from the constraint engine; indicative, cached while nothing changed. The
 * public booking API (blocks B15, B37) uses AvailabilityService.
 */
@Module({
  controllers: [AvailabilityController],
  providers: [AvailabilityService, AvailabilityCache],
  exports: [AvailabilityService],
})
export class AvailabilityModule {}
