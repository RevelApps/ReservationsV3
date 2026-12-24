import {
  Body,
  Controller,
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
  AcceptProposalRequest,
  type DayAvailability,
  ExperienceEventRequest,
  ExperienceOfferQuery,
  type ExperienceOffers,
  GIFT_CARD_CODE_HEADER,
  GiftCardCode,
  ManageAvailabilityMonthQuery,
  ManageAvailabilityQuery,
  ManageCancelRequest,
  ManageChangeRequest,
  type ManageView,
  type MonthAvailability,
  type PublicGiftCardCheck,
  PublicGiftCardCheckRequest,
  PublicAvailabilityMonthQuery,
  PublicAvailabilityQuery,
  type PublicHold,
  PublicHoldRequest,
  type PublicLocation,
  PublicReservationRequest,
  type PublicReservationResult,
  PublicSlug,
  type ManageReview,
  SubmitReviewRequest,
  AttemptEventRequest,
} from '@guestit/contracts';
import type { Request, Response } from 'express';
import { ApiError } from '../../common/api-error';
import { GiftCardsService } from '../gift-cards/gift-cards.service';
import { PublicAbuseGuard } from './public-abuse';
import { ZodBody } from '../../common/zod-body';
import { IdempotentReplay } from '../idempotency/idempotency';
import { Public } from '../tenancy/access';
import { assetIdOf, imageHeaders } from '../widget-design/widget-assets.controller';
import { WidgetAssetsService } from '../widget-design/widget-assets.service';
import { pdfHeaders } from '../menus/menus.controller';
import { MenusService } from '../menus/menus.service';
import { WidgetEmbedService } from '../widget-design/widget-embed.service';
import { ReviewsService } from '../reviews/reviews.service';
import { type GuestCode, PUBLIC_RESERVATION_REPLAY, PublicBookingService } from './public-booking.service';
import { attemptHeaders, BookingAttemptsService } from './booking-attempts.service';
import {
  type ManageScope,
  ManageTokenGuard,
  PublicBookingGuard,
  PublicKindOf,
  type PublicScope,
  PublicScoped,
  PublicScopeResolver,
} from './public-scope';

/**
 * The public booking routes (block B15; decision B17; packages/contracts/src/public).
 * No session; PublicBookingGuard resolves the slug, applies the rate limits
 * and the captcha check, and requires an Idempotency-Key on writes.
 */
/** FEAT-039: a safe code for a failed step: the API's error code, never a message. */
/** FEAT-039: a refusal keeps its code (not a technical failure); anything on the server's side is `server`. */
function errorCodeOf(error: unknown): string {
  return error instanceof ApiError && error.status < 500 ? error.code.toLowerCase() : 'server';
}

@Controller('public/book/:slug')
@Public()
@UseGuards(PublicBookingGuard)
export class PublicBookingController {
  constructor(
    @Inject(PublicBookingService) private readonly booking: PublicBookingService,
    @Inject(WidgetAssetsService) private readonly assets: WidgetAssetsService,
    @Inject(MenusService) private readonly menus: MenusService,
    @Inject(GiftCardsService) private readonly giftCards: GiftCardsService,
    @Inject(PublicAbuseGuard) private readonly abuse: PublicAbuseGuard,
    @Inject(BookingAttemptsService) private readonly attempts: BookingAttemptsService,
  ) {}

  /**
   * FEAT-021 part (b): readable from any site (no credentials), so the embed
   * script on the restaurant's own site shows the published button label and
   * colours (DR-158). Nothing in it is private.
   */
  @Get()
  @PublicKindOf('availability')
  location(
    @PublicScoped() scope: PublicScope,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PublicLocation> {
    response.setHeader('Access-Control-Allow-Origin', '*');
    return this.booking.location(scope);
  }

  @Get('availability')
  @PublicKindOf('availability')
  async day(
    @PublicScoped() scope: PublicScope,
    @Query(new ZodBody(PublicAvailabilityQuery)) query: PublicAvailabilityQuery,
    @Req() request: Request,
  ): Promise<DayAvailability> {
    // FEAT-039 (DR-199): the search and its answer, for the widget attempt in the headers. Recording never
    // changes the answer or its errors.
    const headers = attemptHeaders((name) => request.header(name));
    let day: DayAvailability;
    try {
      day = await this.booking.day(scope, query, await this.guestCode(scope, request));
    } catch (error) {
      await this.attempts.search(
        scope,
        headers,
        { date: query.date, pax: query.pax, type: query.type },
        null,
        errorCodeOf(error),
      );
      throw error;
    }
    await this.attempts.search(scope, headers, { date: query.date, pax: query.pax, type: query.type }, day);
    return day;
  }

  @Get('availability/month')
  @PublicKindOf('availability')
  async month(
    @PublicScoped() scope: PublicScope,
    @Query(new ZodBody(PublicAvailabilityMonthQuery)) query: PublicAvailabilityMonthQuery,
    @Req() request: Request,
  ): Promise<MonthAvailability> {
    return this.booking.month(scope, query, await this.guestCode(scope, request));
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

  /**
   * FEAT-039 (DR-199): a step of a widget attempt that only the page sees (opened, the wish, the offer seen,
   * a time chosen, the form started, sent, an error). No personal data; a repeat of the same event id changes
   * nothing; a location that does not measure accepts and drops it.
   */
  @Post('attempt-events')
  @HttpCode(HttpStatus.ACCEPTED)
  @PublicKindOf('attempt_event')
  async attemptEvent(
    @PublicScoped() scope: PublicScope,
    @Body(new ZodBody(AttemptEventRequest)) body: AttemptEventRequest,
  ): Promise<void> {
    await this.attempts.clientEvent(scope, body as never);
  }

  /**
   * FEAT-025 slice 3 (DR-170): the widget checks a gift card or package code
   * (in the body, never the path). A code that matches nothing usable is
   * counted against the IP; after five, the check answers 429 for a while.
   */
  @Post('gift-card-check')
  @HttpCode(HttpStatus.OK)
  @PublicKindOf('gift_card_check')
  async giftCardCheck(
    @PublicScoped() scope: PublicScope,
    @Body(new ZodBody(PublicGiftCardCheckRequest)) body: { code: string },
    @Req() request: Request,
  ): Promise<PublicGiftCardCheck> {
    try {
      return await this.giftCards.publicCheck(scope, body);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'GIFT_CARD_NOT_FOUND') {
        await this.abuse.miss(request.ip ?? null, scope.locationId);
      }
      throw error;
    }
  }

  @Post('holds')
  @HttpCode(HttpStatus.CREATED)
  @PublicKindOf('hold')
  async hold(
    @PublicScoped() scope: PublicScope,
    @Body(new ZodBody(PublicHoldRequest)) body: PublicHoldRequest,
    @Req() request: Request,
  ): Promise<PublicHold> {
    return this.booking.hold(scope, body, await this.guestCode(scope, request));
  }

  /**
   * DR-191 (K), review round 4: the guest's gift card code for a package's staff-only type, in a header (never
   * the URL). A code that cannot be used counts as a miss, as at the code check; after five misses from this IP
   * a code is ignored here, so the type stays unknown.
   */
  private async guestCode(scope: PublicScope, request: Request): Promise<GuestCode | undefined> {
    const parsed = GiftCardCode.safeParse(request.header(GIFT_CARD_CODE_HEADER));
    if (!parsed.success) return undefined;
    const ip = request.ip ?? null;
    if (await this.abuse.codesBlocked(ip)) return undefined;
    return { code: parsed.data, miss: () => this.abuse.miss(ip, scope.locationId) };
  }

  @Post('reservations')
  @HttpCode(HttpStatus.CREATED)
  @PublicKindOf('reservation')
  @IdempotentReplay(PUBLIC_RESERVATION_REPLAY)
  async reserve(
    @PublicScoped() scope: PublicScope,
    @Body(new ZodBody(PublicReservationRequest)) body: PublicReservationRequest,
    @Req() request: Request,
  ): Promise<PublicReservationResult> {
    // FEAT-039 (DR-199): the booking, linked once to the widget attempt in the headers; never in its way.
    const headers = attemptHeaders((name) => request.header(name));
    let result: PublicReservationResult;
    try {
      result = await this.booking.reserve(scope, body);
    } catch (error) {
      await this.attempts.bookingFailed(scope, headers, errorCodeOf(error));
      throw error;
    }
    await this.attempts.booked(scope, headers, result.reservation);
    return result;
  }

  /**
   * FEAT-021 part (b) (DR-146): a widget image for guests — clean and used by
   * the published design, else 404. Rate limited with the page's reads.
   */
  @Get('images/:assetId')
  @PublicKindOf('availability')
  async image(
    @PublicScoped() scope: PublicScope,
    @Param('assetId') assetId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const file = await this.assets.publicContent(scope, assetIdOf(assetId));
    imageHeaders(response, 'public, max-age=86400', 'cross-origin');
    return new StreamableFile(file.bytes, { type: file.contentType, length: file.bytes.length });
  }

  /**
   * FEAT-024 P9 (DR-161 ab): a menu card's PDF for guests — a published card
   * with a clean file, else 404; each open counts for the month. Rate limited
   * with the page's reads; not cached, so the count stays honest.
   */
  @Get('menus/:menuId')
  @PublicKindOf('availability')
  async menu(
    @PublicScoped() scope: PublicScope,
    @Param('menuId') menuId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const file = await this.menus.publicContent(scope, assetIdOf(menuId));
    pdfHeaders(response, file.name, 'no-store');
    return new StreamableFile(file.bytes, { type: 'application/pdf', length: file.bytes.length });
  }
}

/**
 * The framing policy of /embed/<slug> (FEAT-021 part (b); DR-146, DR-158),
 * asked by the web server for every embed page: 204 with X-Frame-Ancestors —
 * the location's allowed hosts, or 'none' (also for an unknown or malformed
 * slug, so the answer says nothing more than the embed page's own header).
 * No rate limit: the web server asks from one address for every visitor.
 */
@Controller('public/frame-policy')
@Public()
export class FramePolicyController {
  constructor(
    @Inject(PublicScopeResolver) private readonly resolver: PublicScopeResolver,
    @Inject(WidgetEmbedService) private readonly embed: WidgetEmbedService,
  ) {}

  @Get(':slug')
  @HttpCode(HttpStatus.NO_CONTENT)
  async policy(@Param('slug') slug: string, @Res({ passthrough: true }) response: Response): Promise<void> {
    const scope = PublicSlug.safeParse(slug).success ? await this.resolver.location(slug) : null;
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Frame-Ancestors', scope ? await this.embed.frameAncestors(scope) : "'none'");
  }
}

/** Guest self-service (RES-013): the manage token is the only key. */
@Controller('manage/:token')
@Public()
@UseGuards(ManageTokenGuard)
export class ManageController {
  constructor(
    @Inject(PublicBookingService) private readonly booking: PublicBookingService,
    @Inject(ReviewsService) private readonly reviews: ReviewsService,
  ) {}

  // FEAT-024 P10 (DR-161 af): the guest's review of a finished visit, once.
  @Get('review')
  @PublicKindOf('manage_view')
  review(@PublicScoped() scope: ManageScope): Promise<ManageReview> {
    return this.reviews.guestView(scope);
  }

  @Post('review')
  @HttpCode(HttpStatus.CREATED)
  @PublicKindOf('manage_cancel')
  submitReview(
    @PublicScoped() scope: ManageScope,
    @Body(new ZodBody(SubmitReviewRequest)) body: SubmitReviewRequest,
  ): Promise<ManageReview> {
    return this.reviews.submit(scope, body);
  }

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
    @Body(new ZodBody(ManageCancelRequest)) body: ManageCancelRequest,
  ): Promise<ManageView> {
    return this.booking.manageCancel(scope, body);
  }

  // FEAT-022 (DR-147, DR-159): the guest's own change of date, time and party size.
  @Get('availability')
  @PublicKindOf('availability')
  changeDay(
    @PublicScoped() scope: ManageScope,
    @Query(new ZodBody(ManageAvailabilityQuery)) query: ManageAvailabilityQuery,
  ): Promise<DayAvailability> {
    return this.booking.manageDay(scope, query);
  }

  @Get('availability/month')
  @PublicKindOf('availability')
  changeMonth(
    @PublicScoped() scope: ManageScope,
    @Query(new ZodBody(ManageAvailabilityMonthQuery)) query: ManageAvailabilityMonthQuery,
  ): Promise<MonthAvailability> {
    return this.booking.manageMonth(scope, query);
  }

  // ZC item 6: the guest accepts the time the restaurant proposed for their request.
  @Post('proposal/accept')
  @HttpCode(HttpStatus.OK)
  @PublicKindOf('manage_cancel')
  acceptProposal(
    @PublicScoped() scope: ManageScope,
    @Body(new ZodBody(AcceptProposalRequest)) body: AcceptProposalRequest,
  ): Promise<ManageView> {
    return this.booking.manageAcceptProposal(scope, { date: body.date, time: body.time });
  }

  @Post('change')
  @HttpCode(HttpStatus.OK)
  // The guest's writes from a manage link share one limit (10 per IP in 10 minutes).
  @PublicKindOf('manage_cancel')
  change(
    @PublicScoped() scope: ManageScope,
    @Body(new ZodBody(ManageChangeRequest)) body: ManageChangeRequest,
  ): Promise<ManageView> {
    return this.booking.manageChange(scope, body);
  }
}
