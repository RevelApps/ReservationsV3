import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import {
  AttachmentContentQuery,
  type AttachmentLink,
  type AttachmentList,
  AttachmentUploadQuery,
  type AttachmentUploadResult,
} from '@guestit/contracts';
import type { Request, Response } from 'express';
import { ApiError } from '../../common/api-error';
import { ZodBody } from '../../common/zod-body';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { AttachmentsService } from './attachments.service';
import { RawUploadGuard, uploadedBytes } from './raw-upload.guard';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idOf = (value: string) => {
  // A malformed id is simply not found (no difference between malformed and unknown).
  if (!UUID.test(value)) throw ApiError.notFound();
  return value.toLowerCase();
};

/**
 * Reservation attachments (block B30; FEAT-005; DR-91). Staff only. The
 * upload body is the file's raw bytes (no multipart): its declared type is
 * only a transport label — the content decides. Size is enforced before the
 * body is read (Content-Length) and while it is read.
 */
@Controller('orgs/:orgId/locations/:locationId')
export class AttachmentsController {
  constructor(@Inject(AttachmentsService) private readonly attachments: AttachmentsService) {}

  @Get('reservations/:reservationId/attachments')
  @RequirePermission('reservation.read')
  list(@Ctx() ctx: RequestContext, @Param('reservationId') reservationId: string): Promise<AttachmentList> {
    return this.attachments.list(ctx.scope, idOf(reservationId));
  }

  @Post('reservations/:reservationId/attachments')
  @RequirePermission('reservation.modify', { advanced: true })
  @UseGuards(RawUploadGuard)
  async upload(
    @Ctx() ctx: RequestContext,
    @Param('reservationId') reservationId: string,
    @Query(new ZodBody(AttachmentUploadQuery)) query: AttachmentUploadQuery,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AttachmentUploadResult> {
    const { status, result } = await this.attachments.upload(
      ctx.scope,
      idOf(reservationId),
      uploadedBytes(request),
      query.filename,
      ctx.userId,
    );
    response.status(status);
    return result;
  }

  @Get('attachments/:attachmentId/link')
  @RequirePermission('reservation.read')
  link(@Ctx() ctx: RequestContext, @Param('attachmentId') attachmentId: string): Promise<AttachmentLink> {
    const base = `/orgs/${ctx.scope.organisationId}/locations/${ctx.scope.locationId}`;
    return this.attachments.link(ctx.scope, idOf(attachmentId), ctx.userId, base);
  }

  @Get('attachments/:attachmentId/content')
  @RequirePermission('reservation.read')
  async content(
    @Ctx() ctx: RequestContext,
    @Param('attachmentId') attachmentId: string,
    @Query(new ZodBody(AttachmentContentQuery)) query: AttachmentContentQuery,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const file = await this.attachments.content(ctx.scope, idOf(attachmentId), query.token, ctx.userId);
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    // Shown inside the staff app only; an image can never run anything (sandbox), a PDF opens in the browser's viewer.
    response.setHeader(
      'Content-Security-Policy',
      file.contentType === 'application/pdf'
        ? "frame-ancestors 'self'"
        : "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'; sandbox",
    );
    return new StreamableFile(file.bytes, {
      type: file.contentType,
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
      length: file.bytes.length,
    });
  }

  @Delete('attachments/:attachmentId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('reservation.modify', { advanced: true })
  remove(@Ctx() ctx: RequestContext, @Param('attachmentId') attachmentId: string): Promise<void> {
    return this.attachments.remove(ctx.scope, idOf(attachmentId), ctx.userId);
  }
}
