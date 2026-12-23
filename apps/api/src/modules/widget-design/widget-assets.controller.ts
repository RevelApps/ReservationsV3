import { Body, Controller, Get, Inject, Param, Post, Put, Req, Res, StreamableFile, UseGuards } from '@nestjs/common';
import {
  SaveWidgetEmbedRequest,
  type WidgetAssetList,
  type WidgetAssetUploadResult,
  type WidgetEmbed,
} from '@guestit/contracts';
import type { Request, Response } from 'express';
import { ApiError } from '../../common/api-error';
import { ZodBody } from '../../common/zod-body';
import { RawUploadGuard, uploadedBytes } from '../files/raw-upload.guard';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { WidgetAssetsService } from './widget-assets.service';
import { WidgetEmbedService } from './widget-embed.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A malformed id is simply not found. */
export const assetIdOf = (value: string) => {
  if (!UUID.test(value)) throw ApiError.notFound();
  return value.toLowerCase();
};

/**
 * The headers of a delivered widget image: an image never runs anything, nor is
 * it sniffed as something else. Only the public address of a published image is
 * `cross-origin`: guests see it in their web mail, which is another site.
 */
export function imageHeaders(
  response: Response,
  cache: string,
  resourcePolicy: 'same-site' | 'cross-origin' = 'same-site',
): void {
  response.setHeader('Cache-Control', cache);
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  response.setHeader('Cross-Origin-Resource-Policy', resourcePolicy);
}

/** Widget images and the allowed-domain list (FEAT-021 part (b); DR-146, DR-158): settings.modify. */
@Controller('orgs/:orgId/locations/:locationId')
export class WidgetAssetsController {
  constructor(
    @Inject(WidgetAssetsService) private readonly assets: WidgetAssetsService,
    @Inject(WidgetEmbedService) private readonly embed: WidgetEmbedService,
  ) {}

  @Get('widget-assets')
  @RequirePermission('settings.modify')
  list(@Ctx() ctx: RequestContext): Promise<WidgetAssetList> {
    return this.assets.list(ctx.scope);
  }

  @Post('widget-assets')
  @RequirePermission('settings.modify')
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

  @Get('widget-assets/:assetId/content')
  @RequirePermission('settings.modify')
  async content(
    @Ctx() ctx: RequestContext,
    @Param('assetId') assetId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const file = await this.assets.content(ctx.scope, assetIdOf(assetId));
    imageHeaders(response, 'private, no-store');
    return new StreamableFile(file.bytes, { type: file.contentType, length: file.bytes.length });
  }

  @Get('widget-embed')
  @RequirePermission('settings.modify')
  getEmbed(@Ctx() ctx: RequestContext): Promise<WidgetEmbed> {
    return this.embed.get(ctx.scope);
  }

  @Put('widget-embed')
  @RequirePermission('settings.modify')
  saveEmbed(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(SaveWidgetEmbedRequest)) body: SaveWidgetEmbedRequest,
  ): Promise<WidgetEmbed> {
    return this.embed.save(ctx.scope, body.version, body.domains, { actorType: 'staff', actorId: ctx.userId });
  }
}

/**
 * The same image store for the gift card product editor (FEAT-025; register
 * DR-174 a): a gift card manager uploads and picks the voucher image of a
 * product without the widget editor's settings.modify. List, upload and the
 * editor's preview only, served by the one WidgetAssetsService (same rules,
 * scan, limit, audit and row-level security); the widget design, its
 * publishing and the embed list stay settings.modify.
 */
@Controller('orgs/:orgId/locations/:locationId/gift-card-images')
export class GiftCardImagesController {
  constructor(@Inject(WidgetAssetsService) private readonly assets: WidgetAssetsService) {}

  @Get()
  @RequirePermission('giftcard.manage')
  list(@Ctx() ctx: RequestContext): Promise<WidgetAssetList> {
    return this.assets.list(ctx.scope);
  }

  @Post()
  @RequirePermission('giftcard.manage')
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
  @RequirePermission('giftcard.manage')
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
