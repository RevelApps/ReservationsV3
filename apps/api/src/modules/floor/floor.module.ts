import { Module } from '@nestjs/common';
import { FloorController } from './floor.controller';
import { FloorRepository } from './floor.repository';

/**
 * The floor (block B10). The floor rules live once in floor-rules.ts; the
 * constraint engine (block B11), reservations (block B13) and the optimizer
 * read the floor through this module's repository.
 */
@Module({
  controllers: [FloorController],
  providers: [FloorRepository],
  exports: [FloorRepository],
})
export class FloorModule {}
