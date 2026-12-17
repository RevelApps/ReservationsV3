import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import {
  ArchiveMarketingAudienceRequest,
  CreateMarketingAudienceRequest,
  CreateMarketingCampaignRequest,
  type MarketingAudience,
  type MarketingAudienceList,
  type MarketingAudiencePreview,
  MarketingAudiencePreviewRequest,
  type MarketingCampaign,
  type MarketingCampaignList,
  type MarketingPreview,
  MarketingPreviewQuery,
  type MarketingResults,
  MarketingScheduleRequest,
  type MarketingSettings,
  type MarketingSmsSettings,
  type MarketingTestQueued,
  MarketingTestRequest,
  MarketingVersionRequest,
  UpdateMarketingAudienceRequest,
  UpdateMarketingCampaignRequest,
  UpdateMarketingSettingsRequest,
  UpdateMarketingSmsSettingsRequest,
  UpdateMarketingTestNumberRequest,
  type WidgetAssetList,
  type WidgetAssetUploadResult,
} from '@guestit/contracts';
import type { Request, Response } from 'express';
import { ZodBody } from '../../common/zod-body';

import type { AuditActor } from '../audit/audit-writer';
import { RawUploadGuard, uploadedBytes } from '../files/raw-upload.guard';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { WidgetAssetsService } from '../widget-design/widget-assets.service';
import { assetIdOf, imageHeaders } from '../widget-design/widget-assets.controller';
import { MarketingService } from './marketing.service';
import { MarketingSettingsService } from './marketing-settings.service';
import { MarketingSmsService } from './marketing-sms.service';

const staff = (ctx: RequestContext): AuditActor => ({ actorType: 'staff', actorId: ctx.userId });
const uuid = new ParseUUIDPipe({ version: undefined, errorHttpStatusCode: HttpStatus.NOT_FOUND });

/**
 * Audiences of a location (FEAT-026 P1; DR-165): reading and the live count
 * need marketing.read, saving marketing.edit. The count is a POST (the
 * filters are a body) that changes nothing.
 */
@Controller('orgs/:orgId/locations/:locationId/marketing/audiences')
export class MarketingAudiencesController {
  constructor(@Inject(MarketingService) private readonly marketing: MarketingService) {}

  @Get()
  @RequirePermission('marketing.read')
  list(@Ctx() ctx: RequestContext): Promise<MarketingAudienceList> {
    return this.marketing.listAudiences(ctx.scope);
  }

  @Post()
  @RequirePermission('marketing.edit')
  create(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(CreateMarketingAudienceRequest)) body: CreateMarketingAudienceRequest,
  ): Promise<MarketingAudience> {
    return this.marketing.createAudience(ctx.scope, body, staff(ctx));
  }

  @Post('preview')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('marketing.read')
  preview(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(MarketingAudiencePreviewRequest)) body: MarketingAudiencePreviewRequest,
  ): Promise<MarketingAudiencePreview> {
    return this.marketing.previewAudience(ctx.scope, body.filters, body.channel);
  }

  @Put(':audienceId')
  @RequirePermission('marketing.edit')
  update(
    @Ctx() ctx: RequestContext,
    @Param('audienceId', uuid) id: string,
    @Body(new ZodBody(UpdateMarketingAudienceRequest)) body: UpdateMarketingAudienceRequest,
  ): Promise<MarketingAudience> {
    return this.marketing.updateAudience(ctx.scope, id, body, staff(ctx));
  }

  @Post(':audienceId/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('marketing.edit')
  archive(
    @Ctx() ctx: RequestContext,
    @Param('audienceId', uuid) id: string,
    @Body(new ZodBody(ArchiveMarketingAudienceRequest)) body: ArchiveMarketingAudienceRequest,
  ): Promise<MarketingAudience> {
    return this.marketing.archiveAudience(ctx.scope, id, body, staff(ctx));
  }
}

/**
 * Campaigns of a location (FEAT-026 P1; DR-165, DR-175). Reading needs
 * marketing.read, writing and the test send marketing.edit, approving and
 * cancelling marketing.send. Scheduling is marketing.edit at the door: the
 * service schedules with marketing.send, submits for approval when the
 * organisation's approval step is on, and refuses (403) otherwise.
 */
@Controller('orgs/:orgId/locations/:locationId/marketing/campaigns')
export class MarketingCampaignsController {
  constructor(@Inject(MarketingService) private readonly marketing: MarketingService) {}

  @Get()
  @RequirePermission('marketing.read')
  list(@Ctx() ctx: RequestContext): Promise<MarketingCampaignList> {
    return this.marketing.listCampaigns(ctx.scope);
  }

  @Post()
  @RequirePermission('marketing.edit')
  create(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(CreateMarketingCampaignRequest)) body: CreateMarketingCampaignRequest,
  ): Promise<MarketingCampaign> {
    return this.marketing.createCampaign(ctx.scope, body, staff(ctx));
  }

  @Get(':campaignId')
  @RequirePermission('marketing.read')
  get(@Ctx() ctx: RequestContext, @Param('campaignId', uuid) id: string): Promise<MarketingCampaign> {
    return this.marketing.campaign(ctx.scope, id);
  }

  @Put(':campaignId')
  @RequirePermission('marketing.edit')
  update(
    @Ctx() ctx: RequestContext,
    @Param('campaignId', uuid) id: string,
    @Body(new ZodBody(UpdateMarketingCampaignRequest)) body: UpdateMarketingCampaignRequest,
  ): Promise<MarketingCampaign> {
    return this.marketing.updateCampaign(ctx.scope, id, body, staff(ctx));
  }

  @Get(':campaignId/preview')
  @RequirePermission('marketing.read')
  preview(
    @Ctx() ctx: RequestContext,
    @Param('campaignId', uuid) id: string,
    @Query(new ZodBody(MarketingPreviewQuery)) query: MarketingPreviewQuery,
  ): Promise<MarketingPreview> {
    return this.marketing.preview(ctx.scope, id, query.language);
  }

  /**
   * The same e-mail as a page of its own, for the composer's preview frame
   * (as the FEAT-022 e-mail preview): no script runs in it (CSP sandbox), only
   * its own inline styles and images, and only this origin may frame it.
   */
  @Get(':campaignId/preview/page')
  @RequirePermission('marketing.read')
  async previewPage(
    @Ctx() ctx: RequestContext,
    @Param('campaignId', uuid) id: string,
    @Query(new ZodBody(MarketingPreviewQuery)) query: MarketingPreviewQuery,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const preview = await this.marketing.preview(ctx.scope, id, query.language);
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

  @Post(':campaignId/test')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('marketing.edit')
  test(
    @Ctx() ctx: RequestContext,
    @Param('campaignId', uuid) id: string,
    @Body(new ZodBody(MarketingTestRequest)) body: MarketingTestRequest,
  ): Promise<MarketingTestQueued> {
    return this.marketing.test(ctx.scope, id, body, staff(ctx));
  }

  @Post(':campaignId/schedule')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('marketing.edit')
  schedule(
    @Ctx() ctx: RequestContext,
    @Param('campaignId', uuid) id: string,
    @Body(new ZodBody(MarketingScheduleRequest)) body: MarketingScheduleRequest,
  ): Promise<MarketingCampaign> {
    return this.marketing.schedule(ctx.scope, id, body, staff(ctx));
  }

  @Post(':campaignId/approve')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('marketing.send')
  approve(
    @Ctx() ctx: RequestContext,
    @Param('campaignId', uuid) id: string,
    @Body(new ZodBody(MarketingVersionRequest)) body: MarketingVersionRequest,
  ): Promise<MarketingCampaign> {
    return this.marketing.approve(ctx.scope, id, body, staff(ctx));
  }

  @Post(':campaignId/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('marketing.send')
  cancel(
    @Ctx() ctx: RequestContext,
    @Param('campaignId', uuid) id: string,
    @Body(new ZodBody(MarketingVersionRequest)) body: MarketingVersionRequest,
  ): Promise<MarketingCampaign> {
    return this.marketing.cancel(ctx.scope, id, body, staff(ctx));
  }

  @Get(':campaignId/results')
  @RequirePermission('marketing.read')
  results(@Ctx() ctx: RequestContext, @Param('campaignId', uuid) id: string): Promise<MarketingResults> {
    return this.marketing.results(ctx.scope, id);
  }

  @Get(':campaignId/image')
  @RequirePermission('marketing.read')
  async image(
    @Ctx() ctx: RequestContext,
    @Param('campaignId', uuid) id: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const file = await this.marketing.image(ctx.scope, id);
    imageHeaders(response, 'private, no-store');
    return new StreamableFile(file.bytes, { type: file.contentType, length: file.bytes.length });
  }
}

/**
 * The location's image store for the campaign composer (FEAT-026; the one
 * WidgetAssetsService, as for gift card images under DR-174 a): list and
 * upload need marketing.edit, the composer's preview of one image too.
 */
@Controller('orgs/:orgId/locations/:locationId/marketing/images')
export class MarketingImagesController {
  constructor(@Inject(WidgetAssetsService) private readonly assets: WidgetAssetsService) {}

  @Get()
  @RequirePermission('marketing.edit')
  list(@Ctx() ctx: RequestContext): Promise<WidgetAssetList> {
    return this.assets.list(ctx.scope);
  }

  @Post()
  @RequirePermission('marketing.edit')
  @UseGuards(RawUploadGuard)
  async upload(
    @Ctx() ctx: RequestContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<WidgetAssetUploadResult> {
    const { status, result } = await this.assets.upload(ctx.scope, uploadedBytes(request), ctx.userId);
    response.status(status);
    return result;
  }

  @Get(':assetId/content')
  @RequirePermission('marketing.edit')
  async content(
    @Ctx() ctx: RequestContext,
    @Param('assetId') assetId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const file = await this.assets.content(ctx.scope, assetIdOf(assetId));
    imageHeaders(response, 'private, no-store');
    return new StreamableFile(file.bytes, { type: file.contentType, length: file.bytes.length });
  }
}

/** The sender as the composer shows it at a location (marketing.read): the settings, read-only. */
@Controller('orgs/:orgId/locations/:locationId/marketing/settings')
export class LocationMarketingSettingsController {
  constructor(@Inject(MarketingSettingsService) private readonly settings: MarketingSettingsService) {}

  @Get()
  @RequirePermission('marketing.read')
  get(@Ctx() ctx: RequestContext): Promise<MarketingSettings> {
    return this.settings.get(ctx.scope);
  }
}

/**
 * The location's SMS marketing (FEAT-026 P2; DR-176): reading needs
 * marketing.read; the monthly budget marketing.settings; the staff member's
 * own test number marketing.edit (it is their own, never someone else's).
 */
@Controller('orgs/:orgId/locations/:locationId/marketing/sms')
export class MarketingSmsController {
  constructor(@Inject(MarketingSmsService) private readonly sms: MarketingSmsService) {}

  @Get()
  @RequirePermission('marketing.read')
  get(@Ctx() ctx: RequestContext): Promise<MarketingSmsSettings> {
    return this.sms.get(ctx.scope, staff(ctx));
  }

  @Put()
  @RequirePermission('marketing.settings')
  updateBudget(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(UpdateMarketingSmsSettingsRequest)) body: UpdateMarketingSmsSettingsRequest,
  ): Promise<MarketingSmsSettings> {
    return this.sms.updateBudget(ctx.scope, body, staff(ctx));
  }

  @Put('test-number')
  @RequirePermission('marketing.edit')
  updateTestNumber(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(UpdateMarketingTestNumberRequest)) body: UpdateMarketingTestNumberRequest,
  ): Promise<MarketingSmsSettings> {
    return this.sms.updateTestNumber(ctx.scope, body, staff(ctx));
  }
}

/**
 * The organisation's marketing settings (FEAT-026; DR-175): the sender, the
 * own address and its DNS records, the quiet hours, cap and approval step.
 * marketing.settings (organisation admin) for all three routes.
 */
@Controller('orgs/:orgId/marketing/settings')
export class MarketingSettingsController {
  constructor(@Inject(MarketingSettingsService) private readonly settings: MarketingSettingsService) {}

  @Get()
  @RequirePermission('marketing.settings')
  get(@Ctx() ctx: RequestContext): Promise<MarketingSettings> {
    return this.settings.get(ctx.scope);
  }

  @Put()
  @RequirePermission('marketing.settings')
  update(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(UpdateMarketingSettingsRequest)) body: UpdateMarketingSettingsRequest,
  ): Promise<MarketingSettings> {
    return this.settings.update(ctx.scope, body, staff(ctx));
  }

  @Post('verify')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('marketing.settings')
  verify(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(MarketingVersionRequest)) body: MarketingVersionRequest,
  ): Promise<MarketingSettings> {
    return this.settings.verify(ctx.scope, body, staff(ctx));
  }
}
