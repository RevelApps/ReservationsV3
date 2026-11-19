import { Module } from '@nestjs/common';
import { AuthorizationModule } from '../authorization/authorization.module';
import { CapacityModule } from '../capacity/capacity.module';
import { ReservationsModule } from '../reservations/reservations.module';
import { AssignmentWorkflowController } from './assignment-workflow.controller';
import { WalkInsService } from './walk-ins.service';

/**
 * The table assignment workflow (block B18; register DR-71): valid seats,
 * lock and unlock, walk-ins. Writes through the reservation domain and the
 * one assignment service (ADR 0004).
 */
@Module({
  imports: [AuthorizationModule, CapacityModule, ReservationsModule],
  controllers: [AssignmentWorkflowController],
  providers: [WalkInsService],
  // Block B35: the POS walk-in import creates its walk-ins here too.
  exports: [WalkInsService],
})
export class AssignmentWorkflowModule {}
