import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, Post } from '@nestjs/common';
import {
  RemoveZoneRequest,
  type ZoneRemovalImpact,
  type ZoneRemovalResult,
  type ZoneRemovalUndoResult,
} from '@guestit/contracts';
import { z } from 'zod';
import { ApiError } from '../../common/api-error';
import { ZodBody } from '../../common/zod-body';
import type { AuditActor } from '../audit/audit-writer';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { ZoneRemovalService } from './zone-removal.service';

const Uuid = z.uuid();
const idOf = (value: string) => {
  if (!Uuid.safeParse(value).success) throw ApiError.notFound();
  return value;
};
const staff = (ctx: RequestContext): AuditActor => ({ actorType: 'staff', actorId: ctx.userId });

/**
 * FEAT-013 items 3–7 (register DR-137, DR-140, DR-153): what removing a zone
 * touches, the removal with relocation, and its undo. Configuration rights
 * (settings.modify), like every other zone route.
 */
@Controller('orgs/:orgId/locations/:locationId')
export class ZoneRemovalController {
  constructor(@Inject(ZoneRemovalService) private readonly removals: ZoneRemovalService) {}

  @Get('zones/:zoneId/removal')
  @RequirePermission('settings.modify')
  impact(@Ctx() ctx: RequestContext, @Param('zoneId') zoneId: string): Promise<ZoneRemovalImpact> {
    return this.removals.impact(ctx.scope, idOf(zoneId));
  }

  @Post('zones/:zoneId/removal')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('settings.modify')
  remove(
    @Ctx() ctx: RequestContext,
    @Param('zoneId') zoneId: string,
    @Body(new ZodBody(RemoveZoneRequest)) body: RemoveZoneRequest,
  ): Promise<ZoneRemovalResult> {
    return this.removals.remove(ctx.scope, idOf(zoneId), body.version, staff(ctx));
  }

  @Post('zone-removals/:removalId/undo')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('settings.modify')
  undo(@Ctx() ctx: RequestContext, @Param('removalId') removalId: string): Promise<ZoneRemovalUndoResult> {
    return this.removals.undo(ctx.scope, idOf(removalId), staff(ctx));
  }
}
