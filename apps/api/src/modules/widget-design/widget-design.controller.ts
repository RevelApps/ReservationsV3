import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Put,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  SaveWidgetDraftRequest,
  WidgetDesignActionRequest,
  type WidgetDesignState,
  type WidgetEmailPreview,
  WidgetEmailPreviewQuery,
} from '@guestit/contracts';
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

  /** FEAT-022: the confirmation e-mail of the saved draft (nothing is sent). */
  @Get('email-preview')
  @RequirePermission('settings.modify')
  emailPreview(
    @Ctx() ctx: RequestContext,
    @Query(new ZodBody(WidgetEmailPreviewQuery)) query: WidgetEmailPreviewQuery,
  ): Promise<WidgetEmailPreview> {
    return this.designs.emailPreview(ctx.scope, query.language);
  }

  /**
   * The same e-mail as a page of its own, for the editor's preview frame: no
   * script runs in it (CSP sandbox), only its own inline styles and this
   * origin's images, and only this origin may frame it.
   */
  @Get('email-preview/page')
  @RequirePermission('settings.modify')
  async emailPreviewPage(
    @Ctx() ctx: RequestContext,
    @Query(new ZodBody(WidgetEmailPreviewQuery)) query: WidgetEmailPreviewQuery,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const preview = await this.designs.emailPreview(ctx.scope, query.language);
    response.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; img-src 'self' https: data:; style-src 'unsafe-inline'; frame-ancestors 'self'; " +
        'sandbox allow-same-origin',
    );
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'private, no-store');
    const bytes = Buffer.from(preview.html, 'utf8');
    return new StreamableFile(bytes, { type: 'text/html; charset=utf-8', length: bytes.length });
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
