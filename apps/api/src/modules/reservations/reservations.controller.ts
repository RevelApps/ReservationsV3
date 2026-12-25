import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import {
  CancelReservationRequest,
  DeleteReservationRequest,
  ResendConfirmationRequest,
  SetReservationOptionRequest,
  AgreementVersionRequest,
  CreateAgreementRequest,
  type ReservationAgreement,
  type ReservationAgreementList,
  type ReservationReminder,
  SwapTablesRequest,
  type SwapTablesResult,
  GOOGLE_SOURCE_DETAILS,
  POS_SOURCE_DETAIL,
  ConfirmRequestRequest,
  ProposeTimeRequest,
  CreateRedemptionRequest,
  ReverseRedemptionRequest,
  CreateReservationRequest,
  NoShowRequest,
  type Reservation as ReservationDto,
  type ReservationList,
  ReservationQuery,
  type ReservationResult,
  RestoreReservationRequest,
  type CreateSeatChoice,
  type SeatChoice,
  UpdateReservationRequest,
  PhaseRequest,
  VisitRequest,
} from '@guestit/contracts';
import { z } from 'zod';
import { ApiError } from '../../common/api-error';
import { ZodBody } from '../../common/zod-body';
import type { AuditActor } from '../audit/audit-writer';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import type { Reservation } from './reservation-records';
import {
  type CreatedReservation,
  type CreateReservationInput,
  ReservationsService,
  type UpdateReservationInput,
} from './reservations.service';

const Uuid = z.uuid();
const idOf = (value: string) => {
  if (!Uuid.safeParse(value).success) throw ApiError.notFound();
  return value;
};
/**
 * Block B33 (DR-96; FEAT-009 P3): the Google origin details are written only
 * by the public booking path, so a staff-made or staff-edited booking never
 * counts as evidence that guests arrive through Google (422 `reserved`).
 */
function staffDetail(value: string | null | undefined, field: string): void {
  // Block B35: `pos` marks a walk-in imported from the POS; staff never write it either.
  if (value && ((GOOGLE_SOURCE_DETAILS as readonly string[]).includes(value) || value === POS_SOURCE_DETAIL)) {
    throw ApiError.validation([{ field, code: 'reserved' }]);
  }
}

/**
 * The fields only the full editor sends (DR-202): who does not manage the
 * location never sees them, so the server refuses them too (403).
 */
const ADVANCED_CREATE = [
  'durationMinutes',
  'requiredAttributes',
  'preferredAttributes',
  'sourceDetail',
  'occasion',
  'tags',
  'offerId',
  'deposit',
  'invoiceDetails',
] as const satisfies readonly (keyof CreateReservationRequest)[];
/** The planner lets staff stretch a booking, so its duration is not among them. */
const ADVANCED_CHANGE = [
  'requiredAttributes',
  'preferredAttributes',
  'guestId',
  'guest',
  'language',
  'occasion',
  'tags',
  'sourceDetail',
  'reservationTypeId',
  'offerId',
  'deposit',
  'invoiceDetails',
] as const satisfies readonly (keyof UpdateReservationRequest['patch'])[];

const staff = (ctx: RequestContext): AuditActor => ({ actorType: 'staff', actorId: ctx.userId });

/**
 * The reservation API of one location (block B15; packages/contracts/src/reservations).
 * The route asks the base permission; the domain service checks every
 * permission of the action again (table.assign, reservation.overbook) and runs
 * the capacity check under the lock — no rule lives only in a route or a client.
 */
@Controller('orgs/:orgId/locations/:locationId/reservations')
export class ReservationsController {
  constructor(@Inject(ReservationsService) private readonly reservations: ReservationsService) {}

  @Get()
  @RequirePermission('reservation.read')
  async list(
    @Ctx() ctx: RequestContext,
    @Query(new ZodBody(ReservationQuery)) query: ReservationQuery,
  ): Promise<ReservationList> {
    const items = await this.reservations.list(ctx.scope, {
      ...(query.businessDate !== undefined ? { businessDate: query.businessDate } : { from: query.from, to: query.to }),
      ...(query.serviceId !== undefined ? { serviceId: query.serviceId } : {}),
      status: query.status,
      zone: query.zone,
      q: query.q,
      unassigned: query.unassigned === 'true',
      ...(query.type !== undefined ? { type: query.type } : {}),
      ...(query.invoice !== undefined ? { invoice: query.invoice === 'true' } : {}),
    });
    return { items: items.map(toDto) };
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('reservation.create')
  async create(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(CreateReservationRequest)) body: CreateReservationRequest,
  ): Promise<ReservationResult> {
    staffDetail(body.sourceDetail, 'sourceDetail');
    if (ADVANCED_CREATE.some((field) => body[field] !== undefined)) {
      await this.reservations.authoriseAdvanced(ctx.scope, staff(ctx));
    }
    const input: CreateReservationInput = {
      date: body.date,
      time: body.time,
      ...(body.occurrence ? { occurrence: body.occurrence } : {}),
      partySize: body.partySize,
      channel: body.channel,
      ...createSeatOf(body.seat),
      ...(body.durationMinutes !== undefined ? { durationMinutes: body.durationMinutes } : {}),
      ...(body.requiredAttributes ? { requiredAttributes: body.requiredAttributes } : {}),
      ...(body.preferredAttributes ? { preferredAttributes: body.preferredAttributes } : {}),
      ...(body.holdId ? { holdId: body.holdId } : {}),
      source: body.source ?? (body.channel === 'online' ? 'widget' : 'manual'),
      ...(body.sourceDetail ? { sourceDetail: body.sourceDetail } : {}),
      ...(body.bookingStatus ? { bookingStatus: body.bookingStatus } : {}),
      // DR-191 (NM): only an explicit false changes anything.
      ...(body.notifyGuest === false ? { notifyGuest: false } : {}),
      ...(body.requestId ? { requestId: body.requestId } : {}),
      ...(body.guestId ? { guestId: body.guestId } : {}),
      ...(body.guest ? { contact: body.guest } : {}),
      ...(body.language ? { language: body.language } : {}),
      ...(body.occasion ? { occasion: body.occasion } : {}),
      note: body.note ?? null,
      ...(body.tags ? { tags: body.tags } : {}),
      ...(body.deposit ? { deposit: body.deposit } : {}),
      ...(body.offerId ? { offerId: body.offerId } : {}),
      ...(body.reservationTypeId ? { reservationTypeId: body.reservationTypeId } : {}),
      ...(body.override ? { override: body.override } : {}),
      ...(body.invoiceDetails ? { invoiceDetails: body.invoiceDetails } : {}),
    };
    return toResult(await this.reservations.create(ctx.scope, input, staff(ctx)));
  }

  /** FEAT-024 P6: one guest's visit history here (declared before :reservationId). */
  @Get('guest/:guestId')
  @RequirePermission('reservation.read')
  async forGuest(@Ctx() ctx: RequestContext, @Param('guestId') guestId: string): Promise<ReservationList> {
    return { items: (await this.reservations.forGuest(ctx.scope, idOf(guestId))).map(toDto) };
  }

  @Get(':reservationId')
  @RequirePermission('reservation.read')
  async get(@Ctx() ctx: RequestContext, @Param('reservationId') id: string): Promise<ReservationDto> {
    return toDto(await this.reservations.get(ctx.scope, idOf(id)));
  }

  /** FEAT-024 P5: the editor's reminder line. */
  @Get(':reservationId/reminder')
  @RequirePermission('reservation.read')
  reminder(@Ctx() ctx: RequestContext, @Param('reservationId') id: string): Promise<ReservationReminder> {
    return this.reservations.reminder(ctx.scope, idOf(id));
  }

  @Patch(':reservationId')
  @RequirePermission('reservation.modify')
  async update(
    @Ctx() ctx: RequestContext,
    @Param('reservationId') id: string,
    @Body(new ZodBody(UpdateReservationRequest)) body: UpdateReservationRequest,
  ): Promise<ReservationResult> {
    staffDetail(body.patch.sourceDetail, 'patch.sourceDetail');
    if (ADVANCED_CHANGE.some((field) => body.patch[field] !== undefined)) {
      await this.reservations.authoriseAdvanced(ctx.scope, staff(ctx));
    }
    const { seat, guest, ...rest } = body.patch;
    const patch: UpdateReservationInput = {
      version: body.version,
      ...rest,
      ...(seat ? (seat.type === 'zone' ? { seatId: null, zoneId: seat.id } : seatOf(seat)) : {}),
      ...(guest !== undefined ? { contact: guest } : {}),
    };
    return toResult(await this.reservations.update(ctx.scope, idOf(id), patch, staff(ctx)));
  }

  /** FEAT-024 P2: swap the tables of two bookings in one transaction (prototype `wisselDoe`). */
  @Post(':reservationId/swap')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('reservation.modify')
  async swap(
    @Ctx() ctx: RequestContext,
    @Param('reservationId') id: string,
    @Body(new ZodBody(SwapTablesRequest)) body: SwapTablesRequest,
  ): Promise<SwapTablesResult> {
    const result = await this.reservations.swap(ctx.scope, idOf(id), body, staff(ctx));
    return { moved: toDto(result.moved), other: toDto(result.other) };
  }

  @Post(':reservationId/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('reservation.cancel')
  async cancel(
    @Ctx() ctx: RequestContext,
    @Param('reservationId') id: string,
    @Body(new ZodBody(CancelReservationRequest)) body: CancelReservationRequest,
  ): Promise<ReservationDto> {
    return toDto(
      await this.reservations.cancel(ctx.scope, idOf(id), staff(ctx), {
        version: body.version,
        ...(body.late ? { late: true } : {}),
      }),
    );
  }

  /** FEAT-024 P5 (DR-161 e): "Delete" — cancel and hide; the reservation and its history stay. */
  @Post(':reservationId/delete')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('reservation.cancel', { advanced: true })
  async remove(
    @Ctx() ctx: RequestContext,
    @Param('reservationId') id: string,
    @Body(new ZodBody(DeleteReservationRequest)) body: DeleteReservationRequest,
  ): Promise<ReservationDto> {
    return toDto(await this.reservations.remove(ctx.scope, idOf(id), staff(ctx), { version: body.version }));
  }

  /** FEAT-024 P5: the confirmation queued once more. */
  @Post(':reservationId/resend-confirmation')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('reservation.modify', { advanced: true })
  async resendConfirmation(
    @Ctx() ctx: RequestContext,
    @Param('reservationId') id: string,
    @Body(new ZodBody(ResendConfirmationRequest)) _body: ResendConfirmationRequest,
  ): Promise<ReservationDto> {
    return toDto(await this.reservations.resendConfirmation(ctx.scope, idOf(id), staff(ctx)));
  }

  /** ZC item 2: under option until a moment, or lift it (until: null). */
  @Post(':reservationId/option')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('reservation.modify', { advanced: true })
  async setOption(
    @Ctx() ctx: RequestContext,
    @Param('reservationId') id: string,
    @Body(new ZodBody(SetReservationOptionRequest)) body: SetReservationOptionRequest,
  ): Promise<ReservationDto> {
    return toDto(
      await this.reservations.setOption(ctx.scope, idOf(id), staff(ctx), {
        until: body.until === null ? null : new Date(body.until),
        version: body.version,
      }),
    );
  }

  /** Block B17 (human review #2, finding 1): the domain has had these since block B13. */
  @Post(':reservationId/no-show')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('reservation.cancel')
  async noShow(
    @Ctx() ctx: RequestContext,
    @Param('reservationId') id: string,
    @Body(new ZodBody(NoShowRequest)) body: NoShowRequest,
  ): Promise<ReservationDto> {
    return toDto(await this.reservations.markNoShow(ctx.scope, idOf(id), staff(ctx), { version: body.version }));
  }

  @Post(':reservationId/restore')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('reservation.cancel', { advanced: true })
  async restore(
    @Ctx() ctx: RequestContext,
    @Param('reservationId') id: string,
    @Body(new ZodBody(RestoreReservationRequest)) body: RestoreReservationRequest,
  ): Promise<ReservationResult> {
    return toResult(await this.reservations.restore(ctx.scope, idOf(id), staff(ctx), { version: body.version }));
  }

  /** ZC item 6: propose another time for a request; the guest accepts it from the manage link. */
  @Post(':reservationId/proposal')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('reservation.modify', { advanced: true })
  async propose(
    @Ctx() ctx: RequestContext,
    @Param('reservationId') id: string,
    @Body(new ZodBody(ProposeTimeRequest)) body: ProposeTimeRequest,
  ): Promise<ReservationDto> {
    return toDto(
      await this.reservations.proposeTime(ctx.scope, idOf(id), staff(ctx), {
        date: body.date,
        time: body.time,
        ...(body.occurrence ? { occurrence: body.occurrence } : {}),
        version: body.version,
      }),
    );
  }

  @Post(':reservationId/confirm')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('reservation.modify')
  async confirm(
    @Ctx() ctx: RequestContext,
    @Param('reservationId') id: string,
    @Body(new ZodBody(ConfirmRequestRequest)) body: ConfirmRequestRequest,
  ): Promise<ReservationResult> {
    return toResult(
      await this.reservations.confirmRequest(ctx.scope, idOf(id), staff(ctx), {
        ...(body.version !== undefined ? { version: body.version } : {}),
        ...(body.seat ? seatOf(body.seat) : {}),
        ...(body.override ? { override: body.override } : {}),
      }),
    );
  }

  @Post(':reservationId/visit')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('reservation.service')
  async visit(
    @Ctx() ctx: RequestContext,
    @Param('reservationId') id: string,
    @Body(new ZodBody(VisitRequest)) body: VisitRequest,
  ): Promise<ReservationDto> {
    return toDto(
      await this.reservations.setVisit(ctx.scope, idOf(id), body.visitStatus, staff(ctx), { version: body.version }),
    );
  }

  /** The phase label (block B22a; SET-006): never changes the visit status. */
  @Post(':reservationId/phase')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('reservation.service')
  async phase(
    @Ctx() ctx: RequestContext,
    @Param('reservationId') id: string,
    @Body(new ZodBody(PhaseRequest)) body: PhaseRequest,
  ): Promise<ReservationDto> {
    return toDto(
      await this.reservations.setPhase(ctx.scope, idOf(id), body.phaseId, staff(ctx), { version: body.version }),
    );
  }

  /** FEAT-024 P5 part 3 (DR-161 o): the reservation's agreements and benefits. */
  @Get(':reservationId/agreements')
  @RequirePermission('reservation.read')
  async agreements(@Ctx() ctx: RequestContext, @Param('reservationId') id: string): Promise<ReservationAgreementList> {
    return { items: await this.reservations.agreements(ctx.scope, idOf(id)) };
  }

  @Post(':reservationId/agreements')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('reservation.modify', { advanced: true })
  addAgreement(
    @Ctx() ctx: RequestContext,
    @Param('reservationId') id: string,
    @Body(new ZodBody(CreateAgreementRequest)) body: CreateAgreementRequest,
  ): Promise<ReservationAgreement> {
    return this.reservations.addAgreement(ctx.scope, idOf(id), staff(ctx), body);
  }

  @Post(':reservationId/agreements/:agreementId/use')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('reservation.service')
  useAgreement(
    @Ctx() ctx: RequestContext,
    @Param('reservationId') id: string,
    @Param('agreementId') agreementId: string,
    @Body(new ZodBody(AgreementVersionRequest)) body: AgreementVersionRequest,
  ): Promise<ReservationAgreement> {
    return this.reservations.useAgreement(ctx.scope, idOf(id), idOf(agreementId), staff(ctx), body.version);
  }

  @Post(':reservationId/agreements/:agreementId/remove')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('reservation.modify', { advanced: true })
  async removeAgreement(
    @Ctx() ctx: RequestContext,
    @Param('reservationId') id: string,
    @Param('agreementId') agreementId: string,
    @Body(new ZodBody(AgreementVersionRequest)) body: AgreementVersionRequest,
  ): Promise<void> {
    await this.reservations.removeAgreement(ctx.scope, idOf(id), idOf(agreementId), staff(ctx), body.version);
  }

  /**
   * Block B32 (FEAT-007 P7; DR-95 b): records the open quantity of the reward
   * as one redemption. Floor Staff may (`reservation.service`).
   */
  @Post(':reservationId/redemptions')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('reservation.service')
  async redeem(
    @Ctx() ctx: RequestContext,
    @Param('reservationId') id: string,
    @Body(new ZodBody(CreateRedemptionRequest)) body: CreateRedemptionRequest,
  ): Promise<ReservationDto> {
    return toDto(await this.reservations.redeem(ctx.scope, idOf(id), staff(ctx), { version: body.version }));
  }

  /** Block B32 (DR-95 b): a correction — the redemption is reversed, never deleted (`reservation.modify`). */
  @Post(':reservationId/redemptions/:redemptionId/reverse')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('reservation.modify')
  async reverse(
    @Ctx() ctx: RequestContext,
    @Param('reservationId') id: string,
    @Param('redemptionId') redemptionId: string,
    @Body(new ZodBody(ReverseRedemptionRequest)) body: ReverseRedemptionRequest,
  ): Promise<ReservationDto> {
    return toDto(
      await this.reservations.reverseRedemption(ctx.scope, idOf(id), idOf(redemptionId), staff(ctx), {
        version: body.version,
        reason: body.reason,
      }),
    );
  }
}

export function seatOf(seat: SeatChoice): { seatId: string } | { seatTables: string[] } | { zoneId: string } {
  // DR-207: tables put together by staff.
  if (seat.type === 'tables') return { seatTables: seat.ids };
  return seat.type === 'zone' ? { zoneId: seat.id } : { seatId: seat.id };
}

function createSeatOf(
  seat: CreateSeatChoice,
): { seatId: string } | { seatTables: string[] } | { zoneId: string } | { autoSeat: true; autoSeatOrZone: true } {
  // FEAT-023 (DR-160 d): the best table, or no table when none is free.
  if (seat.type === 'auto') return { autoSeat: true, autoSeatOrZone: true };
  return seatOf(seat);
}

export function toResult(created: CreatedReservation): ReservationResult {
  return {
    reservation: toDto(created),
    overridden: created.overridden,
    ...(created.guestLink ? { guestLink: created.guestLink } : {}),
  };
}

export function toDto(r: Reservation): ReservationDto {
  return {
    id: r.id,
    locationId: r.locationId,
    date: r.date,
    time: r.time,
    startAt: r.startAt,
    businessDate: r.businessDate,
    timeZone: r.timeZone,
    durationMinutes: r.durationMinutes,
    partySize: r.partySize,
    zoneId: r.zoneId,
    seatId: r.seatId,
    assignment: r.assignment,
    requiredAttributes: r.requiredAttributes,
    preferredAttributes: r.preferredAttributes,
    bookingStatus: r.bookingStatus,
    visitStatus: r.visitStatus,
    arrivedAt: r.arrivedAt,
    seatedAt: r.seatedAt,
    leftAt: r.leftAt,
    channel: r.channel,
    source: r.source,
    sourceDetail: r.sourceDetail,
    transferred: r.transferred,
    guestId: r.guestId,
    guestBlocked: r.guestBlocked,
    guest: r.guest,
    language: r.language,
    occasion: r.occasion,
    note: r.note,
    tags: r.tags,
    reservationTypeId: r.reservationTypeId,
    offerId: r.offerId,
    offerName: r.offerName,
    phaseId: r.phaseId,
    deposit: r.deposit,
    noShowAt: r.noShowAt,
    noShowFee: r.noShowFee,
    invoiceDetails: r.invoiceDetails,
    hasInvoiceDetails: r.hasInvoiceDetails,
    attachmentCount: r.attachmentCount,
    experience: r.experience,
    hasExperience: r.hasExperience,
    experienceIssued: r.experienceIssued,
    version: r.version,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    cancelledAt: r.cancelledAt,
    optionUntil: r.optionUntil,
    cancelledLate: r.cancelledLate,
    proposal: r.proposal,
  };
}
