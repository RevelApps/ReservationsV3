import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Patch, Post, Query } from '@nestjs/common';
import {
  type ChannelReport,
  ChannelReportQuery,
  type GoogleIntegration,
  UpdateGoogleIntegrationRequest,
} from '@guestit/contracts';
import { ZodBody } from '../../../common/zod-body';
import type { AuditActor } from '../../audit/audit-writer';
import { RequirePermission } from '../../tenancy/access';
import { Ctx, type RequestContext } from '../../tenancy/request-context';
import { GoogleReportService } from './google-report.service';
import { GoogleService } from './google.service';

const staff = (ctx: RequestContext): AuditActor => ({ actorType: 'staff', actorId: ctx.userId });

/**
 * Google Reservations of one location (block B33; packages/contracts/src/integrations/google.ts).
 * The page needs settings.modify (FEAT-009 § 5 item 2: there is no separate
 * read permission for settings); the channel report needs report.read.
 */
@Controller('orgs/:orgId/locations/:locationId')
export class GoogleController {
  constructor(
    @Inject(GoogleService) private readonly google: GoogleService,
    @Inject(GoogleReportService) private readonly reports: GoogleReportService,
  ) {}

  @Get('integrations/google')
  @RequirePermission('settings.modify')
  get(@Ctx() ctx: RequestContext): Promise<GoogleIntegration> {
    return this.google.get(ctx.scope);
  }

  @Patch('integrations/google')
  @RequirePermission('settings.modify')
  update(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(UpdateGoogleIntegrationRequest)) body: UpdateGoogleIntegrationRequest,
  ): Promise<GoogleIntegration> {
    return this.google.update(ctx.scope, body, staff(ctx));
  }

  @Post('integrations/google/reachability')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('settings.modify')
  check(@Ctx() ctx: RequestContext): Promise<GoogleIntegration> {
    return this.google.check(ctx.scope, staff(ctx));
  }

  @Get('reports/channels')
  @RequirePermission('report.read')
  report(
    @Ctx() ctx: RequestContext,
    @Query(new ZodBody(ChannelReportQuery)) query: ChannelReportQuery,
  ): Promise<ChannelReport> {
    return this.reports.report(ctx.scope, query);
  }
}
