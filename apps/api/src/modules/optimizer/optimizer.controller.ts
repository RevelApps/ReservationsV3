import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Post, Put } from '@nestjs/common';
import {
  ApplyPlanRequest,
  type ApplyPlanResult,
  type LocationOptimizerConfig,
  type OrganisationOptimizerConfig,
  type Plan,
  PlanRequest,
  UpdateLocationOptimizerConfigRequest,
  UpdateOrganisationOptimizerConfigRequest,
} from '@guestit/contracts';
import { ZodBody } from '../../common/zod-body';
import type { AuditActor } from '../audit/audit-writer';
import { toDto } from '../reservations/reservations.controller';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { OptimizerConfigService } from './optimizer-config.service';
import { OptimizerService } from './optimizer.service';

const staff = (ctx: RequestContext): AuditActor => ({ actorType: 'staff', actorId: ctx.userId });

/** The organisation's optimizer defaults (block B19; OPT-011; register DR-85). */
@Controller('orgs/:orgId/optimizer')
export class OrganisationOptimizerController {
  constructor(@Inject(OptimizerConfigService) private readonly config: OptimizerConfigService) {}

  @Get('config')
  @RequirePermission('optimizer.configure')
  get(@Ctx() ctx: RequestContext): Promise<OrganisationOptimizerConfig> {
    return this.config.getOrganisation(ctx.scope);
  }

  @Put('config')
  @RequirePermission('optimizer.configure')
  update(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(UpdateOrganisationOptimizerConfigRequest)) body: UpdateOrganisationOptimizerConfigRequest,
  ): Promise<OrganisationOptimizerConfig> {
    return this.config.updateOrganisation(ctx.scope, body, staff(ctx));
  }
}

/**
 * A location's optimizer (block B19; OPT-002..004, OPT-011; decision B11):
 * its configuration, a plan for one service (read only) and applying the
 * moves staff accept. The services check every permission again.
 */
@Controller('orgs/:orgId/locations/:locationId')
export class LocationOptimizerController {
  constructor(
    @Inject(OptimizerConfigService) private readonly config: OptimizerConfigService,
    @Inject(OptimizerService) private readonly optimizer: OptimizerService,
  ) {}

  @Get('optimizer/config')
  @RequirePermission('optimizer.configure')
  get(@Ctx() ctx: RequestContext): Promise<LocationOptimizerConfig> {
    return this.config.getLocation(ctx.scope);
  }

  @Put('optimizer/config')
  @RequirePermission('optimizer.configure')
  update(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(UpdateLocationOptimizerConfigRequest)) body: UpdateLocationOptimizerConfigRequest,
  ): Promise<LocationOptimizerConfig> {
    return this.config.updateLocation(ctx.scope, body, staff(ctx));
  }

  @Post('assignments/plan')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('table.assign')
  plan(@Ctx() ctx: RequestContext, @Body(new ZodBody(PlanRequest)) body: PlanRequest): Promise<Plan> {
    return this.optimizer.plan(ctx.scope, body, staff(ctx));
  }

  @Post('assignments/plan/apply')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('table.assign')
  async apply(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(ApplyPlanRequest)) body: ApplyPlanRequest,
  ): Promise<ApplyPlanResult> {
    const result = await this.optimizer.apply(ctx.scope, body, staff(ctx));
    return { planId: result.planId, applied: result.applied, reservations: result.reservations.map(toDto) };
  }
}
