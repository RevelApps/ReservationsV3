import { Module } from '@nestjs/common';
import { ReportingController } from './reporting.controller';
import { OptimizerKpiService } from './optimizer-kpis.service';
import { ReportingService } from './reporting.service';

/** Reporting: the location and cross-location reports (block B21a) and the optimizer KPIs (block B21b; DR-88). */
@Module({
  controllers: [ReportingController],
  providers: [ReportingService, OptimizerKpiService],
  exports: [ReportingService],
})
export class ReportingModule {}
