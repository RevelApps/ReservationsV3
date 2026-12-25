import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Post, Put } from '@nestjs/common';
import {
  type FloorPlanPreview,
  type FloorPlanSet,
  PreviewFloorPlanRequest,
  ReplaceFloorPlanRequest,
} from '@guestit/contracts';
import { ZodBody } from '../../common/zod-body';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { FloorPlanRepository } from './floor-plan.repository';

/**
 * The drawn floor plan of one location (FEAT-041; register DR-208;
 * packages/contracts/src/floor/floor-plan.ts). Whoever sees reservations sees
 * the drawing; taking it over from the till is configuration.
 */
@Controller('orgs/:orgId/locations/:locationId/floor-plan')
export class FloorPlanController {
  constructor(@Inject(FloorPlanRepository) private readonly plans: FloorPlanRepository) {}

  @Get()
  @RequirePermission('reservation.read')
  read(@Ctx() ctx: RequestContext): Promise<FloorPlanSet> {
    return this.plans.read(ctx.scope);
  }

  /** Writes nothing: what this file would link, and what stays out. */
  @Post('import/preview')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('settings.modify')
  preview(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(PreviewFloorPlanRequest)) body: PreviewFloorPlanRequest,
  ): Promise<FloorPlanPreview> {
    return this.plans.preview(ctx.scope, body.layout);
  }

  @Put()
  @RequirePermission('settings.modify')
  replace(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(ReplaceFloorPlanRequest)) body: ReplaceFloorPlanRequest,
  ): Promise<FloorPlanSet> {
    return this.plans.replace(ctx.scope, body, { actorType: 'staff', actorId: ctx.userId });
  }
}
