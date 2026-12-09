import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, Post, Put, Query } from '@nestjs/common';
import {
  AnonymiseGuestRequest,
  CreateGuestRequest,
  type Guest,
  type GuestExport,
  GuestInvoiceDetailsRequest,
  type GuestPage,
  GuestQuery,
  MergeGuestRequest,
  type MergeResult,
  ReasonRequest,
  RecordConsentRequest,
  type UndoMergeResult,
  UpdateGuestRequest,
} from '@guestit/contracts';
import { z } from 'zod';
import { ApiError } from '../../common/api-error';
import { ZodBody } from '../../common/zod-body';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { GuestMergeService } from './guest-merge.service';
import { GuestService } from './guest.service';

const Uuid = z.uuid();

/** A record id from the path; anything that is not a UUID is unknown → 404. */
function idOf(value: string): string {
  if (!Uuid.safeParse(value).success) throw ApiError.notFound();
  return value;
}

/**
 * Guest routes (block B08; packages/contracts/src/guests/guest.ts). Guests are
 * organisation-wide (HQ-005): every route is perLocation, so a grant at any
 * location of the organisation reaches its guests, while location data is
 * limited to the reached locations. Another organisation's guest answers 404.
 */
@Controller('orgs/:orgId')
export class GuestsController {
  constructor(
    @Inject(GuestService) private readonly guests: GuestService,
    @Inject(GuestMergeService) private readonly merges: GuestMergeService,
  ) {}

  @Get('guests')
  @RequirePermission('guest.read', { perLocation: true })
  search(@Ctx() ctx: RequestContext, @Query(new ZodBody(GuestQuery)) query: GuestQuery): Promise<GuestPage> {
    return this.guests.search(ctx, query);
  }

  @Post('guests')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('guest.modify', { perLocation: true })
  create(@Ctx() ctx: RequestContext, @Body(new ZodBody(CreateGuestRequest)) body: CreateGuestRequest): Promise<Guest> {
    return this.guests.create(ctx, body);
  }

  @Get('guests/:guestId')
  @RequirePermission('guest.read', { perLocation: true })
  get(@Ctx() ctx: RequestContext, @Param('guestId') guestId: string): Promise<Guest> {
    return this.guests.get(ctx, idOf(guestId));
  }

  @Put('guests/:guestId')
  @RequirePermission('guest.modify', { perLocation: true })
  update(
    @Ctx() ctx: RequestContext,
    @Param('guestId') guestId: string,
    @Body(new ZodBody(UpdateGuestRequest)) body: UpdateGuestRequest,
  ): Promise<Guest> {
    return this.guests.update(ctx, idOf(guestId), body);
  }

  /** FEAT-024 P6 (DR-161 e; decision B9): "Delete" anonymises the guest; managers only. */
  @Post('guests/:guestId/anonymise')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('guest.merge', { perLocation: true })
  async anonymise(
    @Ctx() ctx: RequestContext,
    @Param('guestId') guestId: string,
    @Body(new ZodBody(AnonymiseGuestRequest)) body: AnonymiseGuestRequest,
  ): Promise<void> {
    await this.guests.anonymise(ctx, idOf(guestId), body);
  }

  /** Block B31 (FEAT-006 P4; DR-93): *Save to guest profile*, or null to remove the saved details. */
  @Put('guests/:guestId/invoice-details')
  @RequirePermission('guest.modify', { perLocation: true })
  saveInvoiceDetails(
    @Ctx() ctx: RequestContext,
    @Param('guestId') guestId: string,
    @Body(new ZodBody(GuestInvoiceDetailsRequest)) body: GuestInvoiceDetailsRequest,
  ): Promise<Guest> {
    return this.guests.saveInvoiceDetails(ctx, idOf(guestId), body);
  }

  @Post('guests/:guestId/consent-events')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('guest.modify', { perLocation: true })
  recordConsent(
    @Ctx() ctx: RequestContext,
    @Param('guestId') guestId: string,
    @Body(new ZodBody(RecordConsentRequest)) body: RecordConsentRequest,
  ): Promise<Guest> {
    return this.guests.recordConsent(ctx, idOf(guestId), body);
  }

  @Post('guests/:guestId/merge')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('guest.merge', { perLocation: true })
  merge(
    @Ctx() ctx: RequestContext,
    @Param('guestId') guestId: string,
    @Body(new ZodBody(MergeGuestRequest)) body: MergeGuestRequest,
  ): Promise<MergeResult> {
    return this.merges.merge(ctx, idOf(guestId), body);
  }

  @Post('guest-merges/:mergeId/undo')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('guest.merge', { perLocation: true })
  undo(
    @Ctx() ctx: RequestContext,
    @Param('mergeId') mergeId: string,
    @Body(new ZodBody(ReasonRequest)) body: ReasonRequest,
  ): Promise<UndoMergeResult> {
    return this.merges.undo(ctx, idOf(mergeId), body.reason);
  }

  @Post('guests/:guestId/export')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('guest.export', { perLocation: true, allowReadOnly: true })
  export(
    @Ctx() ctx: RequestContext,
    @Param('guestId') guestId: string,
    @Body(new ZodBody(ReasonRequest)) body: ReasonRequest,
  ): Promise<GuestExport> {
    return this.guests.export(ctx, idOf(guestId), body.reason);
  }
}
