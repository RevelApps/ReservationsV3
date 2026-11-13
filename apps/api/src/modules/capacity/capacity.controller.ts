import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Inject, Param, Post, Put } from '@nestjs/common';
import { type CapacitySettings, CreateHoldRequest, type Hold, UpdateCapacitySettingsRequest } from '@guestit/contracts';
import { z } from 'zod';
import { ApiError } from '../../common/api-error';
import { ZodBody } from '../../common/zod-body';
import type { AuditActor } from '../audit/audit-writer';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { CapacitySettingsRepository } from './capacity-settings.repository';
import { CapacityService } from './capacity.service';

const Uuid = z.uuid();
const idOf = (value: string) => {
  if (!Uuid.safeParse(value).success) throw ApiError.notFound();
  return value;
};
const staff = (ctx: RequestContext): AuditActor => ({ actorType: 'staff', actorId: ctx.userId });

/**
 * Capacity routes of one location (block B12; packages/contracts/src/capacity/capacity.ts):
 * the settings need capacity.modify; holds need reservation.create.
 */
@Controller('orgs/:orgId/locations/:locationId')
export class CapacityController {
  constructor(
    @Inject(CapacitySettingsRepository) private readonly settings: CapacitySettingsRepository,
    @Inject(CapacityService) private readonly capacity: CapacityService,
  ) {}

  @Get('capacity-settings')
  @RequirePermission('capacity.modify')
  getSettings(@Ctx() ctx: RequestContext): Promise<CapacitySettings> {
    return this.settings.get(ctx.scope);
  }

  @Put('capacity-settings')
  @RequirePermission('capacity.modify')
  updateSettings(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(UpdateCapacitySettingsRequest)) body: UpdateCapacitySettingsRequest,
  ): Promise<CapacitySettings> {
    return this.settings.update(ctx.scope, body, staff(ctx));
  }

  @Post('holds')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('reservation.create')
  createHold(@Ctx() ctx: RequestContext, @Body(new ZodBody(CreateHoldRequest)) body: CreateHoldRequest): Promise<Hold> {
    return this.capacity.createHold(ctx.scope, body, staff(ctx));
  }

  @Delete('holds/:holdId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('reservation.create')
  releaseHold(@Ctx() ctx: RequestContext, @Param('holdId') holdId: string): Promise<void> {
    return this.capacity.releaseHold(ctx.scope, idOf(holdId), staff(ctx));
  }
}
