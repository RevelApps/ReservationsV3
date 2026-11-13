import { Module } from '@nestjs/common';
import { ConstraintsService } from './constraints.service';

/**
 * The constraint engine (block B11): the feasible-set service. No routes in
 * this block; capacity (B12), reservations (B13), suggestions (B18) and the
 * optimizer (B20) import it. The rules live once, in constraint-engine.ts.
 */
@Module({
  providers: [ConstraintsService],
  exports: [ConstraintsService],
})
export class ConstraintsModule {}
