import { Module } from '@nestjs/common';
import { AssignmentsModule } from '../assignments/assignments.module';
import { AuthorizationModule } from '../authorization/authorization.module';
import { CapacityModule } from '../capacity/capacity.module';
import { ReservationsService } from './reservations.service';

/**
 * The reservation domain (block B13): create, change, cancel, no-show,
 * restore, confirm requests and the visit status. Internal in this block; the
 * reservation API and its routes follow in block B15.
 */
@Module({
  imports: [AssignmentsModule, AuthorizationModule, CapacityModule],
  providers: [ReservationsService],
  exports: [ReservationsService],
})
export class ReservationsModule {}
