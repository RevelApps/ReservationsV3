import { Module } from '@nestjs/common';
import { AuthorizationModule } from '../../authorization/authorization.module';
import { GoogleReportService } from './google-report.service';
import { GoogleController } from './google.controller';
import { GoogleService } from './google.service';

/**
 * Google Reservations, phase 1 (block B33; GGL-001; FEAT-009; ADR 0011): an
 * integration module with no reservation logic. Bookings through the link
 * take the one public booking path (public-booking.service.ts), which reads
 * the owner's choice through google-records.ts. Nothing here calls Google.
 */
@Module({
  imports: [AuthorizationModule],
  controllers: [GoogleController],
  providers: [GoogleService, GoogleReportService],
})
export class GoogleModule {}
