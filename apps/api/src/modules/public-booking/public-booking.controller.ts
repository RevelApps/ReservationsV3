import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Post, Query, UseGuards } from '@nestjs/common';
import {
  type DayAvailability,
  ExperienceEventRequest,
  ExperienceOfferQuery,
  type ExperienceOffers,
  ManageCancelRequest,
  type ManageView,
  type MonthAvailability,
  PublicAvailabilityMonthQuery,
  PublicAvailabilityQuery,
  type PublicHold,
  PublicHoldRequest,
  type PublicLocation,
  PublicReservationRequest,
  type PublicReservationResult,
} from '@guestit/contracts';
import { ZodBody } from '../../common/zod-body';
import { IdempotentReplay } from '../idempotency/idempotency';
import { Public } from '../tenancy/access';
import { PUBLIC_RESERVATION_REPLAY, PublicBookingService } from './public-booking.service';
import {
  type ManageScope,
  ManageTokenGuard,
  PublicBookingGuard,
  PublicKindOf,
  type PublicScope,
  PublicScoped,
} from './public-scope';

/**
 * The public booking routes (block B15; decision B17; packages/contracts/src/public).
 * No session; PublicBookingGuard resolves the slug, applies the rate limits
 * and the captcha check, and requires an Idempotency-Key on writes.
 */
@Controller('public/book/:slug')
@Public()
@UseGuards(PublicBookingGuard)
export class PublicBookingController {
  constructor(@Inject(PublicBookingService) private readonly booking: PublicBookingService) {}

  @Get()
  @PublicKindOf('availability')
  location(@PublicScoped() scope: PublicScope): Promise<PublicLocation> {
    return this.booking.location(scope);
  }

  @Get('availability')
  @PublicKindOf('availability')
  day(
    @PublicScoped() scope: PublicScope,
    @Query(new ZodBody(PublicAvailabilityQuery)) query: PublicAvailabilityQuery,
  ): Promise<DayAvailability> {
    return this.booking.day(scope, query);
  }

  @Get('availability/month')
  @PublicKindOf('availability')
  month(
    @PublicScoped() scope: PublicScope,
    @Query(new ZodBody(PublicAvailabilityMonthQuery)) query: PublicAvailabilityMonthQuery,
  ): Promise<MonthAvailability> {
    return this.booking.month(scope, query);
  }

  /** Block B32 (FEAT-007 P3): up to two Booking Experience offers for the chosen time; indicative. */
  @Get('experiences')
  @PublicKindOf('availability')
  experiences(
    @PublicScoped() scope: PublicScope,
    @Query(new ZodBody(ExperienceOfferQuery)) query: ExperienceOfferQuery,
  ): Promise<ExperienceOffers> {
    return this.booking.experienceOffers(scope, query);
  }

  /** Block B32 (FEAT-007 P13; DR-19): "shown" and "selected", once per widget session; no personal data. */
  @Post('experience-events')
  @HttpCode(HttpStatus.ACCEPTED)
  @PublicKindOf('experience_event')
  async experienceEvent(
    @PublicScoped() scope: PublicScope,
    @Body(new ZodBody(ExperienceEventRequest)) body: ExperienceEventRequest,
  ): Promise<void> {
    await this.booking.experienceEvent(scope, body);
  }

  @Post('holds')
  @HttpCode(HttpStatus.CREATED)
  @PublicKindOf('hold')
  hold(
    @PublicScoped() scope: PublicScope,
    @Body(new ZodBody(PublicHoldRequest)) body: PublicHoldRequest,
  ): Promise<PublicHold> {
    return this.booking.hold(scope, body);
  }

  @Post('reservations')
  @HttpCode(HttpStatus.CREATED)
  @PublicKindOf('reservation')
  @IdempotentReplay(PUBLIC_RESERVATION_REPLAY)
  reserve(
    @PublicScoped() scope: PublicScope,
    @Body(new ZodBody(PublicReservationRequest)) body: PublicReservationRequest,
  ): Promise<PublicReservationResult> {
    return this.booking.reserve(scope, body);
  }
}

/** Guest self-service (RES-013): the manage token is the only key. */
@Controller('manage/:token')
@Public()
@UseGuards(ManageTokenGuard)
export class ManageController {
  constructor(@Inject(PublicBookingService) private readonly booking: PublicBookingService) {}

  @Get()
  @PublicKindOf('manage_view')
  view(@PublicScoped() scope: ManageScope): Promise<ManageView> {
    return this.booking.manageView(scope);
  }

  @Post('cancel')
  @HttpCode(HttpStatus.OK)
  @PublicKindOf('manage_cancel')
  cancel(
    @PublicScoped() scope: ManageScope,
    @Body(new ZodBody(ManageCancelRequest)) _body: ManageCancelRequest,
  ): Promise<ManageView> {
    return this.booking.manageCancel(scope);
  }
}
