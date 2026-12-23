import { Module } from '@nestjs/common';
import { AuthorizationModule } from '../authorization/authorization.module';
import { ServicesModule } from '../services/services.module';
import { ReportingController } from './reporting.controller';
import { BookingAnalysisService } from './booking-analysis.service';
import { GiftCardReportService } from './gift-card-report.service';
import { AdviceService } from './advice.service';
import { OptimizerKpiService } from './optimizer-kpis.service';
import { ReportingService } from './reporting.service';
import { TodayService } from './today.service';

/** Reporting: the location and cross-location reports (block B21a) and the optimizer KPIs (block B21b; DR-88), the gift card report (FEAT-025 item 12), the watcher (FEAT-037). */
@Module({
  // giftcard.read is checked by the gift card report (FEAT-025 item 12).
  imports: [ServicesModule, AuthorizationModule],
  controllers: [ReportingController],
  providers: [
    ReportingService,
    OptimizerKpiService,
    TodayService,
    GiftCardReportService,
    BookingAnalysisService,
    AdviceService,
  ],
  exports: [ReportingService],
})
export class ReportingModule {}
