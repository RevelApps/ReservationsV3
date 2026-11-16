import { Body, Controller, Get, Inject, Put, Query } from '@nestjs/common';
import {
  type HqDay,
  HqDayQuery,
  type HqWeek,
  HqWeekQuery,
  type SiblingLinks,
  UpdateSiblingLinksRequest,
} from '@guestit/contracts';
import { ZodBody } from '../../common/zod-body';
import type { AuditActor } from '../audit/audit-writer';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { HqService } from './hq.service';

const staff = (ctx: RequestContext): AuditActor => ({ actorType: 'staff', actorId: ctx.userId });

/**
 * HQ (block B22c; DR-75): organisation scope only. reservation.read here
 * needs an organisation-wide (or platform) grant: a location membership
 * answers 403, another organisation 404.
 */
@Controller('orgs/:orgId')
export class HqController {
  constructor(@Inject(HqService) private readonly hq: HqService) {}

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
