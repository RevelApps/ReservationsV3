import { Controller, Get, Inject, Query } from '@nestjs/common';
import {
  type DayStrip,
  DayStripQuery,
  type GiftCardReport,
  type AdviceSummary,
  AdviceSummaryQuery,
  type LocationAdvice,
  type LocationReport,
  type OptimizerKpis,
  type OrganisationReport,
  ReportQuery,
  type TodayOverview,
  TodayQuery,
  type BookingAnalysis,
  BookingAnalysisQuery,
} from '@guestit/contracts';
import { ZodBody } from '../../common/zod-body';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { BookingAnalysisService } from './booking-analysis.service';
import { AdviceService } from './advice.service';
import { GiftCardReportService } from './gift-card-report.service';
import { OptimizerKpiService } from './optimizer-kpis.service';
import { ReportingService } from './reporting.service';
import { TodayService } from './today.service';

/**
 * Reporting (block B21a; REP-001..004; register DR-88). The location report
 * needs report.read at the location; the cross-location report sits on the
 * organisation route, where report.read needs an organisation-wide (or
 * platform) grant — a location membership answers 403 (REP-004 acceptance:
 * organisation scope only).
 */
@Controller('orgs/:orgId')
export class ReportingController {
  constructor(
    @Inject(ReportingService) private readonly reports: ReportingService,
    @Inject(OptimizerKpiService) private readonly kpis: OptimizerKpiService,
    @Inject(TodayService) private readonly today: TodayService,
    @Inject(GiftCardReportService) private readonly giftCards: GiftCardReportService,
    @Inject(BookingAnalysisService) private readonly bookingAnalysis: BookingAnalysisService,
    @Inject(AdviceService) private readonly advice: AdviceService,
  ) {}

  /** The Today screen (FEAT-014 item 4, FEAT-017; DR-144, DR-154): every staff member who sees reservations. */
  @Get('locations/:locationId/today')
  @RequirePermission('reservation.read')
  todayOverview(@Ctx() ctx: RequestContext, @Query(new ZodBody(TodayQuery)) query: TodayQuery): Promise<TodayOverview> {
    return this.today.overview(ctx.scope, query.date);
  }

  /** The phone Bookings day strip (FEAT-017 item 3): fourteen days with counts or closed. */
  @Get('locations/:locationId/day-strip')
  @RequirePermission('reservation.read')
  dayStrip(@Ctx() ctx: RequestContext, @Query(new ZodBody(DayStripQuery)) query: DayStripQuery): Promise<DayStrip> {
    return this.today.strip(ctx.scope, query.from);
  }

  @Get('locations/:locationId/reports/summary')
  @RequirePermission('report.read')
  location(@Ctx() ctx: RequestContext, @Query(new ZodBody(ReportQuery)) query: ReportQuery): Promise<LocationReport> {
    return this.reports.location(ctx.scope, query);
  }

  /** Optimizer KPIs and the prediction calibration of the location (block B21b; OPT-010, PRED-005). */
  @Get('locations/:locationId/reports/optimizer')
  @RequirePermission('report.read')
  optimizer(@Ctx() ctx: RequestContext, @Query(new ZodBody(ReportQuery)) query: ReportQuery): Promise<OptimizerKpis> {
    return this.kpis.location(ctx.scope, query);
  }

  /** FEAT-039 (DR-199): the booking analysis, read only; the period by the attempts' local opening date. */
  @Get('locations/:locationId/reports/booking-analysis')
  @RequirePermission('report.read')
  bookingAnalysisFor(
    @Ctx() ctx: RequestContext,
    @Query(new ZodBody(BookingAnalysisQuery)) query: BookingAnalysisQuery,
  ): Promise<BookingAnalysis> {
    return this.bookingAnalysis.location(ctx.scope, query);
  }

  /** The watcher (FEAT-037; register DR-197): read-only advice on tables and their rules for the period. */
  @Get('locations/:locationId/reports/advice')
  @RequirePermission('report.read')
  adviceFor(@Ctx() ctx: RequestContext, @Query(new ZodBody(ReportQuery)) query: ReportQuery): Promise<LocationAdvice> {
    return this.advice.location(ctx.scope, query);
  }

  /** FEAT-037 part 4: Claude words the advice; `available: false` while the AI is off (DR-23). */
  @Get('locations/:locationId/reports/advice/summary')
  @RequirePermission('report.read')
  adviceSummary(
    @Ctx() ctx: RequestContext,
    @Query(new ZodBody(AdviceSummaryQuery)) query: AdviceSummaryQuery,
  ): Promise<AdviceSummary> {
    return this.advice.summary(ctx.scope, query);
  }

  @Get('reports/summary')
  @RequirePermission('report.read')
  organisation(
    @Ctx() ctx: RequestContext,
    @Query(new ZodBody(ReportQuery)) query: ReportQuery,
  ): Promise<OrganisationReport> {
    return this.reports.organisation(ctx.scope, query);
  }

  /**
   * Gift cards and the outstanding liability of the location (FEAT-025 item 12; DR-171 g):
   * report.read here, and giftcard.read in the same scope (checked by the service).
   */
  @Get('locations/:locationId/reports/gift-cards')
  @RequirePermission('report.read')
  giftCardsAtLocation(
    @Ctx() ctx: RequestContext,
    @Query(new ZodBody(ReportQuery)) query: ReportQuery,
  ): Promise<GiftCardReport> {
    return this.giftCards.location(ctx.scope, ctx.userId, query);
  }

  /** The organisation's gift cards: both permissions held organisation-wide (as REP-004). */
  @Get('reports/gift-cards')
  @RequirePermission('report.read')
  giftCardsOfOrganisation(
    @Ctx() ctx: RequestContext,
    @Query(new ZodBody(ReportQuery)) query: ReportQuery,
  ): Promise<GiftCardReport> {
    return this.giftCards.organisation(ctx.scope, ctx.userId, query);
  }
}
