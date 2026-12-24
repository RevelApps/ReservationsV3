import { Module } from '@nestjs/common';
import { AssignmentsModule } from '../assignments/assignments.module';
import { AuthorizationModule } from '../authorization/authorization.module';
import { CapacityModule } from '../capacity/capacity.module';
import { FloorModule } from '../floor/floor.module';
import { GuestsModule } from '../guests/guests.module';
import { PredictionsModule } from '../predictions/predictions.module';
import { ReservationsController } from './reservations.controller';
import { ReservationsService } from './reservations.service';
import { ZoneRemovalController } from './zone-removal.controller';
import { ZoneRemovalService } from './zone-removal.service';

/**
 * The reservation domain (block B13): create, change, cancel, no-show,
 * restore, confirm requests and the visit status. Block B15 adds the
 * reservation API (ReservationsController).
 */
@Module({
  imports: [AssignmentsModule, AuthorizationModule, CapacityModule, FloorModule, GuestsModule, PredictionsModule],
  controllers: [ReservationsController, ZoneRemovalController],
  providers: [ReservationsService, ZoneRemovalService],
  exports: [ReservationsService],
})
export class ReservationsModule {}
