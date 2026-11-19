import { Module } from '@nestjs/common';
import { AuthorizationModule } from '../authorization/authorization.module';
import { ReportingModule } from '../reporting/reporting.module';
import { ExperienceOffersService } from './experience-offers.service';
import { ExperienceReportService } from './experience-report.service';
import { ExperiencesController } from './experiences.controller';
import { ExperiencesService } from './experiences.service';

/**
 * Booking Experiences and rewards (block B32; EXP-001; FEAT-007; ADR 0008).
 * The settings and the report live here; the offers are exported to the
 * public booking routes. The reservation write path checks a chosen offer and
 * writes the agreement through experience-gate.ts, inside its own
 * transaction; redemptions are reservation writes (reservations.service.ts).
 */
@Module({
  imports: [AuthorizationModule, ReportingModule],
  controllers: [ExperiencesController],
  providers: [ExperiencesService, ExperienceOffersService, ExperienceReportService],
  exports: [ExperienceOffersService],
})
export class ExperiencesModule {}
