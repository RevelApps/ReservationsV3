import { Module } from '@nestjs/common';
import { AssignmentsModule } from '../assignments/assignments.module';
import { AuthorizationModule } from '../authorization/authorization.module';
import { CapacityController } from './capacity.controller';
import { CapacitySettingsRepository } from './capacity-settings.repository';
import { CapacityService } from './capacity.service';

/**
 * Capacity, concurrency and holds (block B12). The rules live in the
 * constraint engine (constraints/capacity-rules.ts); this module locks,
 * reads and writes. Reservations (block B13) create and cancel through
 * CapacityService.
 */
@Module({
  imports: [AssignmentsModule, AuthorizationModule],
  controllers: [CapacityController],
  providers: [CapacityService, CapacitySettingsRepository],
  exports: [CapacityService],
})
export class CapacityModule {}
