import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  type PipeTransform,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  type MarketingAutomation,
  MarketingAutomationKind,
  type MarketingAutomationList,
  MarketingAutomationPreviewQuery,
  type MarketingPreview,
  type MarketingResults,
  MarketingVersionRequest,
  UpdateMarketingAutomationRequest,
} from '@guestit/contracts';
import { ApiError } from '../../common/api-error';
import { ZodBody } from '../../common/zod-body';
import type { AuditActor } from '../audit/audit-writer';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { MarketingAutomationsService } from './marketing-automations.service';

const staff = (ctx: RequestContext): AuditActor => ({ actorType: 'staff', actorId: ctx.userId });

/** An unknown automation is not found (404), like an unknown id. */
class AutomationKindPipe implements PipeTransform<string, MarketingAutomationKind> {
  transform(value: string): MarketingAutomationKind {
    const parsed = MarketingAutomationKind.safeParse(value);
    if (!parsed.success) throw ApiError.notFound();
    return parsed.data;
  }
}
const kindPipe = new AutomationKindPipe();

/**
 * Automations of a location (FEAT-026 P3; DR-177): reading, the preview and
 * the results need marketing.read; saving, switching on (marketing.send
 * decides on or awaiting approval inside) and switching off need
 * marketing.edit; approving needs marketing.send.
 */
@Controller('orgs/:orgId/locations/:locationId/marketing/automations')
export class MarketingAutomationsController {
  constructor(@Inject(MarketingAutomationsService) private readonly automations: MarketingAutomationsService) {}

  @Get()
  @RequirePermission('marketing.read')
  list(@Ctx() ctx: RequestContext): Promise<MarketingAutomationList> {
    return this.automations.list(ctx.scope);
  }

  @Put(':kind')
  @RequirePermission('marketing.edit')
  update(
    @Ctx() ctx: RequestContext,
    @Param('kind', kindPipe) kind: MarketingAutomationKind,
    @Body(new ZodBody(UpdateMarketingAutomationRequest)) body: UpdateMarketingAutomationRequest,
  ): Promise<MarketingAutomation> {
    return this.automations.update(ctx.scope, kind, body, staff(ctx));
  }

  @Post(':kind/enable')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('marketing.edit')
  enable(
    @Ctx() ctx: RequestContext,
    @Param('kind', kindPipe) kind: MarketingAutomationKind,
    @Body(new ZodBody(MarketingVersionRequest)) body: MarketingVersionRequest,
  ): Promise<MarketingAutomation> {
    return this.automations.enable(ctx.scope, kind, body, staff(ctx));
  }

  @Post(':kind/approve')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('marketing.send')
  approve(
    @Ctx() ctx: RequestContext,
    @Param('kind', kindPipe) kind: MarketingAutomationKind,
    @Body(new ZodBody(MarketingVersionRequest)) body: MarketingVersionRequest,
  ): Promise<MarketingAutomation> {
    return this.automations.approve(ctx.scope, kind, body, staff(ctx));
  }

  @Post(':kind/disable')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('marketing.edit')
  disable(
    @Ctx() ctx: RequestContext,
    @Param('kind', kindPipe) kind: MarketingAutomationKind,
    @Body(new ZodBody(MarketingVersionRequest)) body: MarketingVersionRequest,
  ): Promise<MarketingAutomation> {
    return this.automations.disable(ctx.scope, kind, body, staff(ctx));
  }

  @Get(':kind/preview')
  @RequirePermission('marketing.read')
  preview(
    @Ctx() ctx: RequestContext,
    @Param('kind', kindPipe) kind: MarketingAutomationKind,
    @Query(new ZodBody(MarketingAutomationPreviewQuery)) query: MarketingAutomationPreviewQuery,
  ): Promise<MarketingPreview> {
    return this.automations.preview(ctx.scope, kind, query);
  }

  @Get(':kind/results')
  @RequirePermission('marketing.read')
  results(
    @Ctx() ctx: RequestContext,
    @Param('kind', kindPipe) kind: MarketingAutomationKind,
  ): Promise<MarketingResults> {
    return this.automations.results(ctx.scope, kind);
  }
}
