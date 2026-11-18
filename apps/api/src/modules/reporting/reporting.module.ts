import { Module } from '@nestjs/common';
import { ReportingController } from './reporting.controller';
import { ReportingService } from './reporting.service';

/** Reporting: the location report and the cross-location report (block B21a; DR-88). */
@Module({
  controllers: [ReportingController],
  providers: [ReportingService],
})
export class ReportingModule {}
