import { Module } from '@nestjs/common';
import { AuthorizationModule } from '../authorization/authorization.module';
import { ReservationTypesController } from './reservation-types.controller';
import { ReservationTypesService } from './reservation-types.service';

/**
 * Reservation types and colours (block B29; RES-015; FEAT-003; register
 * DR-78). The reservation write path and the public booking page read types
 * through reservation-type-records.ts, inside their own transactions.
 */
@Module({
  imports: [AuthorizationModule],
  controllers: [ReservationTypesController],
  providers: [ReservationTypesService],
})
export class ReservationTypesModule {}
