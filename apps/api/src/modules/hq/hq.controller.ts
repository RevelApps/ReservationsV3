import { Body, Controller, Get, Inject, Put, Query, Res, StreamableFile } from '@nestjs/common';
import {
  type HqDay,
  HqDayQuery,
  type HqWeek,
  HqWeekQuery,
  type SiblingLinks,
  UpdateSiblingLinksRequest,
} from '@guestit/contracts';
import type { Response } from 'express';
import { ZodBody } from '../../common/zod-body';
import type { AuditActor } from '../audit/audit-writer';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { DataExportService } from './data-export.service';
import { HqService } from './hq.service';

const staff = (ctx: RequestContext): AuditActor => ({ actorType: 'staff', actorId: ctx.userId });

/**
 * HQ (block B22c; DR-75): organisation scope only. reservation.read here
 * needs an organisation-wide (or platform) grant: a location membership
 * answers 403, another organisation 404.
 */
@Controller('orgs/:orgId')
export class HqController {
  constructor(
    @Inject(HqService) private readonly hq: HqService,
    @Inject(DataExportService) private readonly exports: DataExportService,
  ) {}

  /**
   * The organisation's data as a ZIP of CSV files (block B28b; DR-83 c):
   * organisation-wide guest.export with step-up; open in read-only (a GET).
   */
  @Get('export')
  @RequirePermission('guest.export', { stepUp: true })
  async export(@Ctx() ctx: RequestContext, @Res({ passthrough: true }) response: Response): Promise<StreamableFile> {
    const { file, filename } = await this.exports.export(ctx);
    response.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(file, {
      type: 'application/zip',
      disposition: `attachment; filename="${filename}"`,
      length: file.length,
    });
  }

  @Get('reservations')
  @RequirePermission('reservation.read')
  day(@Ctx() ctx: RequestContext, @Query(new ZodBody(HqDayQuery)) q: HqDayQuery): Promise<HqDay> {
    return this.hq.day(ctx.scope, q.businessDate);
  }

  @Get('reservations/week')
  @RequirePermission('reservation.read')
  week(@Ctx() ctx: RequestContext, @Query(new ZodBody(HqWeekQuery)) q: HqWeekQuery): Promise<HqWeek> {
    return this.hq.week(ctx.scope, q.from);
  }

  @Get('sibling-links')
  @RequirePermission('settings.modify')
  siblings(@Ctx() ctx: RequestContext): Promise<SiblingLinks> {
    return this.hq.siblings(ctx.scope);
  }

  @Put('sibling-links')
  @RequirePermission('settings.modify')
  updateSiblings(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(UpdateSiblingLinksRequest)) body: UpdateSiblingLinksRequest,
  ): Promise<SiblingLinks> {
    return this.hq.updateSiblings(ctx.scope, body, staff(ctx));
  }
}
