import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Inject, Param, Post, Put, Query } from '@nestjs/common';
import {
  CreateReservationTypeRequest,
  ReorderReservationTypesRequest,
  type ReservationType,
  type ReservationTypeCounts,
  ReservationTypeCountsQuery,
  type ReservationTypeList,
  UpdateReservationTypeRequest,
} from '@guestit/contracts';
import { z } from 'zod';
import { ApiError } from '../../common/api-error';
import { ZodBody } from '../../common/zod-body';
import type { AuditActor } from '../audit/audit-writer';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { ReservationTypesService } from './reservation-types.service';

const Uuid = z.uuid();
const idOf = (value: string) => {
  if (!Uuid.safeParse(value).success) throw ApiError.notFound();
  return value;
};
const staff = (ctx: RequestContext): AuditActor => ({ actorType: 'staff', actorId: ctx.userId });

/**
 * A location's reservation types (block B29; packages/contracts/src/reservations/reservation-types.ts).
 * Reading needs reservation.read (the screens show the colours); changes need
 * settings.modify (FEAT-003 § 6); the counts need report.read.
 */
@Controller('orgs/:orgId/locations/:locationId')
export class ReservationTypesController {
  constructor(@Inject(ReservationTypesService) private readonly types: ReservationTypesService) {}

  @Get('reservation-types')
  @RequirePermission('reservation.read')
  async list(@Ctx() ctx: RequestContext): Promise<ReservationTypeList> {
    return { items: await this.types.list(ctx.scope) };
  }

  @Post('reservation-types')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('settings.modify')
  create(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(CreateReservationTypeRequest)) body: CreateReservationTypeRequest,
  ): Promise<ReservationType> {
    return this.types.create(ctx.scope, body, staff(ctx));
  }

  @Put('reservation-types/order')
  @RequirePermission('settings.modify')
  async reorder(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(ReorderReservationTypesRequest)) body: ReorderReservationTypesRequest,
  ): Promise<ReservationTypeList> {
    return { items: await this.types.reorder(ctx.scope, body.ids, staff(ctx)) };
  }

  @Put('reservation-types/:reservationTypeId')
  @RequirePermission('settings.modify')
  update(
    @Ctx() ctx: RequestContext,
    @Param('reservationTypeId') typeId: string,
    @Body(new ZodBody(UpdateReservationTypeRequest)) body: UpdateReservationTypeRequest,
  ): Promise<ReservationType> {
    return this.types.update(ctx.scope, idOf(typeId), body, staff(ctx));
  }

  @Delete('reservation-types/:reservationTypeId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('settings.modify')
  delete(@Ctx() ctx: RequestContext, @Param('reservationTypeId') typeId: string): Promise<void> {
    return this.types.delete(ctx.scope, idOf(typeId), staff(ctx));
  }

  @Get('reports/reservation-types')
  @RequirePermission('report.read')
  counts(
    @Ctx() ctx: RequestContext,
    @Query(new ZodBody(ReservationTypeCountsQuery)) query: ReservationTypeCountsQuery,
  ): Promise<ReservationTypeCounts> {
    return this.types.counts(ctx.scope, query);
  }
}
