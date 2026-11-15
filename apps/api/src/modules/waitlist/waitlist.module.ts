import { Module } from '@nestjs/common';
import { AuthorizationModule } from '../authorization/authorization.module';
import { CapacityModule } from '../capacity/capacity.module';
import { ReservationsModule } from '../reservations/reservations.module';
import { WaitlistController } from './waitlist.controller';
import { WaitlistService } from './waitlist.service';

/** The waitlist (block B17; RES-009): books through the reservation domain. */
@Module({
  imports: [AuthorizationModule, CapacityModule, ReservationsModule],
  controllers: [WaitlistController],
  providers: [WaitlistService],
})
export class WaitlistModule {}
