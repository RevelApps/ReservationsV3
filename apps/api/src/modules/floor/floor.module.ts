import { Module } from '@nestjs/common';
import { FloorController } from './floor.controller';
import { FloorPlanController } from './floor-plan.controller';
import { FloorPlanRepository } from './floor-plan.repository';
import { FloorRepository } from './floor.repository';

/**
 * The floor (block B10). The floor rules live once in floor-rules.ts; the
 * constraint engine (block B11), reservations (block B13) and the optimizer
 * read the floor through this module's repository.
 */
@Module({
  controllers: [FloorController, FloorPlanController],
  providers: [FloorRepository, FloorPlanRepository],
  exports: [FloorRepository],
})
export class FloorModule {}
