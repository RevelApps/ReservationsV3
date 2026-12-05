import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Post, Put } from '@nestjs/common';
import { SaveWidgetDraftRequest, WidgetDesignActionRequest, type WidgetDesignState } from '@guestit/contracts';
import { ZodBody } from '../../common/zod-body';
import type { AuditActor } from '../audit/audit-writer';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { WidgetDesignService } from './widget-design.service';

const staff = (ctx: RequestContext): AuditActor => ({ actorType: 'staff', actorId: ctx.userId });

/** The widget editor (FEAT-021; DR-157): settings.modify, as the other widget settings. */
@Controller('orgs/:orgId/locations/:locationId/widget-design')
export class WidgetDesignController {
  constructor(@Inject(WidgetDesignService) private readonly designs: WidgetDesignService) {}

  @Get()
  @RequirePermission('settings.modify')
  get(@Ctx() ctx: RequestContext): Promise<WidgetDesignState> {
    return this.designs.get(ctx.scope);
  }

  @Put('draft')
  @RequirePermission('settings.modify')
  saveDraft(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(SaveWidgetDraftRequest)) body: SaveWidgetDraftRequest,
  ): Promise<WidgetDesignState> {
    return this.designs.saveDraft(ctx.scope, body.version, body.design, staff(ctx));
  }

  @Post('publish')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('settings.modify')
  publish(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(WidgetDesignActionRequest)) body: WidgetDesignActionRequest,
  ): Promise<WidgetDesignState> {
    return this.designs.publish(ctx.scope, body.version, staff(ctx));
  }

  @Post('restore')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('settings.modify')
  restore(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(WidgetDesignActionRequest)) body: WidgetDesignActionRequest,
  ): Promise<WidgetDesignState> {
    return this.designs.restore(ctx.scope, body.version, staff(ctx));
  }
}
