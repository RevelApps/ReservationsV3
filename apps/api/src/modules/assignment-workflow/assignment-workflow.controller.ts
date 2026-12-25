import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, Post, Query } from '@nestjs/common';
import {
  AssignmentLockRequest,
  type FeasibleDraftList,
  FeasibleDraftRequest,
  type FeasibleList,
  FeasibleRequest,
  type Reservation as ReservationDto,
  type ReservationResult,
  type WalkInOptions,
  WalkInOptionsQuery,
  WalkInRequest,
} from '@guestit/contracts';
import { z } from 'zod';
import { ApiError } from '../../common/api-error';
import { ZodBody } from '../../common/zod-body';
import type { AuditActor } from '../audit/audit-writer';
import { toDto, toResult } from '../reservations/reservations.controller';
import { ReservationsService } from '../reservations/reservations.service';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { toFeasibleSeat, WalkInsService } from './walk-ins.service';

const Uuid = z.uuid();
const idOf = (value: string) => {
  if (!Uuid.safeParse(value).success) throw ApiError.notFound();
  return value;
};
const staff = (ctx: RequestContext): AuditActor => ({ actorType: 'staff', actorId: ctx.userId });

/**
 * The table assignment workflow of one location (block B18;
 * packages/contracts/src/assignments). Assigning or moving a table stays the
 * reservation PATCH with a seat; these routes list valid seats, lock and
 * unlock, and seat walk-ins. The domain services check every permission
 * again; the table is written only by the assignment service.
 */
@Controller('orgs/:orgId/locations/:locationId')
export class AssignmentWorkflowController {
  constructor(
    @Inject(ReservationsService) private readonly reservations: ReservationsService,
    @Inject(WalkInsService) private readonly walkIns: WalkInsService,
  ) {}

  @Post('assignments/feasible')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('table.assign')
  async feasible(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(FeasibleRequest)) body: FeasibleRequest,
  ): Promise<FeasibleList> {
    const found = await this.reservations.feasible(ctx.scope, body.reservationId, staff(ctx));
    return {
      reservationId: body.reservationId,
      items: found.ranked.map((seat, index) => toFeasibleSeat(seat, found.partySize, index)),
      reasons: found.reasons,
    };
  }

  /** FEAT-023 (DR-160 d): the seats for a booking not saved yet (read only). */
  @Post('assignments/feasible-draft')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('table.assign')
  async feasibleDraft(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(FeasibleDraftRequest)) body: FeasibleDraftRequest,
  ): Promise<FeasibleDraftList> {
    const found = await this.reservations.feasibleDraft(ctx.scope, body, staff(ctx));
    return {
      items: found.ranked.map((seat, index) => toFeasibleSeat(seat, found.partySize, index)),
      reasons: found.reasons,
      durationMinutes: found.durationMinutes,
      ...(found.unavailable ? { unavailable: found.unavailable } : {}),
    };
  }

  @Post('assignments/:assignmentId/lock')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('table.lock', { advanced: true })
  async lock(
    @Ctx() ctx: RequestContext,
    @Param('assignmentId') id: string,
    @Body(new ZodBody(AssignmentLockRequest)) body: AssignmentLockRequest,
  ): Promise<ReservationDto> {
    return toDto(await this.reservations.setAssignmentLock(ctx.scope, idOf(id), true, staff(ctx), body));
  }

  @Post('assignments/:assignmentId/unlock')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('table.lock', { advanced: true })
  async unlock(
    @Ctx() ctx: RequestContext,
    @Param('assignmentId') id: string,
    @Body(new ZodBody(AssignmentLockRequest)) body: AssignmentLockRequest,
  ): Promise<ReservationDto> {
    return toDto(await this.reservations.setAssignmentLock(ctx.scope, idOf(id), false, staff(ctx), body));
  }

  @Get('walk-ins/options')
  @RequirePermission('reservation.read')
  walkInOptions(
    @Ctx() ctx: RequestContext,
    @Query(new ZodBody(WalkInOptionsQuery)) query: WalkInOptionsQuery,
  ): Promise<WalkInOptions> {
    return this.walkIns.options(ctx.scope, query.partySize);
  }

  @Post('walk-ins')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('reservation.create')
  async walkIn(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(WalkInRequest)) body: WalkInRequest,
  ): Promise<ReservationResult> {
    return toResult(await this.walkIns.create(ctx.scope, body, staff(ctx)));
  }
}
