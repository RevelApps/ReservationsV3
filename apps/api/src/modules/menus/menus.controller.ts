import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import {
  AttachmentUploadQuery,
  CreateMenuRequest,
  type Menu,
  type MenuList,
  ReorderMenusRequest,
  UpdateMenuRequest,
} from '@guestit/contracts';
import type { Request, Response } from 'express';
import { ZodBody } from '../../common/zod-body';
import type { AuditActor } from '../audit/audit-writer';
import { RawUploadGuard, uploadedBytes } from '../files/raw-upload.guard';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { assetIdOf } from '../widget-design/widget-assets.controller';
import { MenusService } from './menus.service';

const staff = (ctx: RequestContext): AuditActor => ({ actorType: 'staff', actorId: ctx.userId });

/** The headers of a delivered menu PDF: shown inline, never sniffed as something else, sandboxed. */
export function pdfHeaders(response: Response, name: string, cache: string): void {
  response.setHeader('Cache-Control', cache);
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  response.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  response.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(name)}`);
}

/** Menu cards (FEAT-024 P9; register DR-161 ab): settings.modify. */
@Controller('orgs/:orgId/locations/:locationId/menus')
export class MenusController {
  constructor(@Inject(MenusService) private readonly menus: MenusService) {}

  @Get()
  @RequirePermission('settings.modify')
  list(@Ctx() ctx: RequestContext): Promise<MenuList> {
    return this.menus.list(ctx.scope);
  }

  @Post()
  @RequirePermission('settings.modify')
  create(@Ctx() ctx: RequestContext, @Body(new ZodBody(CreateMenuRequest)) body: CreateMenuRequest): Promise<Menu> {
    return this.menus.create(ctx.scope, body, staff(ctx));
  }

  @Put('order')
  @RequirePermission('settings.modify')
  reorder(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(ReorderMenusRequest)) body: ReorderMenusRequest,
  ): Promise<MenuList> {
    return this.menus.reorder(ctx.scope, body.ids, staff(ctx));
  }

  @Put(':menuId')
  @RequirePermission('settings.modify')
  update(
    @Ctx() ctx: RequestContext,
    @Param('menuId') menuId: string,
    @Body(new ZodBody(UpdateMenuRequest)) body: UpdateMenuRequest,
  ): Promise<Menu> {
    return this.menus.update(ctx.scope, assetIdOf(menuId), body, staff(ctx));
  }

  @Delete(':menuId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('settings.modify')
  remove(@Ctx() ctx: RequestContext, @Param('menuId') menuId: string): Promise<void> {
    return this.menus.remove(ctx.scope, assetIdOf(menuId), staff(ctx));
  }

  @Post(':menuId/file')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('settings.modify')
  @UseGuards(RawUploadGuard)
  upload(
    @Ctx() ctx: RequestContext,
    @Param('menuId') menuId: string,
    @Query(new ZodBody(AttachmentUploadQuery)) query: AttachmentUploadQuery,
    @Req() request: Request,
  ): Promise<Menu> {
    return this.menus.upload(ctx.scope, assetIdOf(menuId), uploadedBytes(request), query.filename, staff(ctx));
  }

  @Get(':menuId/file')
  @RequirePermission('settings.modify')
  async content(
    @Ctx() ctx: RequestContext,
    @Param('menuId') menuId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const file = await this.menus.content(ctx.scope, assetIdOf(menuId));
    pdfHeaders(response, file.name, 'private, no-store');
    return new StreamableFile(file.bytes, { type: 'application/pdf', length: file.bytes.length });
  }
}
