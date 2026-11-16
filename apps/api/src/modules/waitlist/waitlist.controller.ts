import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import {
  CreateWaitlistEntryRequest,
  UpdateWaitlistEntryRequest,
  WaitlistAnswerRequest,
  WaitlistConvertRequest,
  type WaitlistEntry as WaitlistEntryDto,
  type WaitlistList,
  WaitlistOfferRequest,
  WaitlistQuery,
  WaitlistRemoveRequest,
  type WaitlistResult as WaitlistResultDto,
} from '@guestit/contracts';
import { z } from 'zod';
import { ApiError } from '../../common/api-error';
import { ZodBody } from '../../common/zod-body';
import type { AuditActor } from '../audit/audit-writer';
import { toDto as reservationDto } from '../reservations/reservations.controller';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { type WaitlistEntry, type WaitlistResult, WaitlistService } from './waitlist.service';

const Uuid = z.uuid();
const idOf = (value: string) => {
  if (!Uuid.safeParse(value).success) throw ApiError.notFound();
  return value;
};
const staff = (ctx: RequestContext): AuditActor => ({ actorType: 'staff', actorId: ctx.userId });

/**
 * The waitlist of one location (block B17; packages/contracts/src/waitlist).
 * The route asks the base permission; the service checks again and books
 * through the one reservation write path.
 */
@Controller('orgs/:orgId/locations/:locationId/waitlist')
export class WaitlistController {
  constructor(@Inject(WaitlistService) private readonly waitlist: WaitlistService) {}

  @Get()
  @RequirePermission('reservation.read')
  async list(
    @Ctx() ctx: RequestContext,
    @Query(new ZodBody(WaitlistQuery)) query: WaitlistQuery,
  ): Promise<WaitlistList> {
    return { items: (await this.waitlist.list(ctx.scope, query.businessDate)).map(toDto) };
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('reservation.create')
  async add(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(CreateWaitlistEntryRequest)) body: CreateWaitlistEntryRequest,
  ): Promise<WaitlistEntryDto> {
    return toDto(await this.waitlist.add(ctx.scope, body, staff(ctx)));
  }

  @Patch(':entryId')
  @RequirePermission('reservation.create')
  async update(
    @Ctx() ctx: RequestContext,
    @Param('entryId') id: string,
    @Body(new ZodBody(UpdateWaitlistEntryRequest)) body: UpdateWaitlistEntryRequest,
  ): Promise<WaitlistEntryDto> {
    return toDto(await this.waitlist.update(ctx.scope, idOf(id), body, staff(ctx)));
  }

  @Post(':entryId/offer')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('reservation.create')
  async offer(
    @Ctx() ctx: RequestContext,
    @Param('entryId') id: string,
    @Body(new ZodBody(WaitlistOfferRequest)) body: WaitlistOfferRequest,
  ): Promise<WaitlistEntryDto> {
    return toDto(await this.waitlist.offer(ctx.scope, idOf(id), body, staff(ctx)));
  }

  @Post(':entryId/answer')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('reservation.create')
  async answer(
    @Ctx() ctx: RequestContext,
    @Param('entryId') id: string,
    @Body(new ZodBody(WaitlistAnswerRequest)) body: WaitlistAnswerRequest,
  ): Promise<WaitlistResultDto> {
    return toResult(await this.waitlist.answer(ctx.scope, idOf(id), body, staff(ctx)));
  }

  @Post(':entryId/convert')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('reservation.create')
  async convert(
    @Ctx() ctx: RequestContext,
    @Param('entryId') id: string,
    @Body(new ZodBody(WaitlistConvertRequest)) body: WaitlistConvertRequest,
  ): Promise<WaitlistResultDto> {
    return toResult(await this.waitlist.convert(ctx.scope, idOf(id), body, staff(ctx)));
  }

  @Post(':entryId/remove')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('reservation.create')
  async remove(
    @Ctx() ctx: RequestContext,
    @Param('entryId') id: string,
    @Body(new ZodBody(WaitlistRemoveRequest)) body: WaitlistRemoveRequest,
  ): Promise<WaitlistEntryDto> {
    return toDto(await this.waitlist.remove(ctx.scope, idOf(id), body.version, staff(ctx)));
  }
}

function toResult(result: WaitlistResult): WaitlistResultDto {
  return {
    entry: toDto(result.entry),
    outcome: result.outcome,
    reservation: result.reservation ? reservationDto(result.reservation) : null,
  };
}

function toDto(entry: WaitlistEntry): WaitlistEntryDto {
  return {
    id: entry.id,
    locationId: entry.locationId,
    businessDate: entry.businessDate,
    name: entry.name,
    phone: entry.phone,
    email: entry.email,
    language: entry.language,
    partySize: entry.partySize,
    wantedTime: entry.wantedTime,
    quotedMinutes: entry.quotedMinutes,
    priority: entry.priority,
    note: entry.note,
    status: entry.status,
    offer: entry.offer
      ? {
          seatId: entry.offer.seatId,
          offeredAt: entry.offer.offeredAt.toISOString(),
          expiresAt: entry.offer.expiresAt.toISOString(),
          expired: entry.offer.expired,
        }
      : null,
    reservationId: entry.reservationId,
    version: entry.version,
    createdAt: entry.createdAt.toISOString(),
    closedAt: entry.closedAt?.toISOString() ?? null,
  };
}
