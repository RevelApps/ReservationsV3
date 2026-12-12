import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import {
  ArchiveGiftCardProductRequest,
  CancelGiftCardRequest,
  CreateGiftCardProductRequest,
  ExtendGiftCardRequest,
  type GiftCardDetail,
  type GiftCardList,
  GiftCardListQuery,
  type GiftCardProduct,
  type GiftCardProductList,
  type GiftCardProductTypeLink,
  type GiftCardVoucherQueued,
  LookupGiftCardRequest,
  RedeemGiftCardRequest,
  ReleaseGiftCardClaimRequest,
  type ReservationGiftCardLine,
  ResendGiftCardVoucherRequest,
  ReverseGiftCardEntryRequest,
  SellGiftCardRequest,
  type SoldGiftCard,
  UpdateGiftCardProductRequest,
  UpdateGiftCardProductTypeLinkRequest,
} from '@guestit/contracts';
import type { Response } from 'express';
import type { z } from 'zod';
import { ZodBody } from '../../common/zod-body';
import type { AuditActor } from '../audit/audit-writer';
import { IdempotentReplay } from '../idempotency/idempotency';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { GIFT_CARD_SALE_REPLAY, GiftCardsService } from './gift-cards.service';

const staff = (ctx: RequestContext): AuditActor => ({ actorType: 'staff', actorId: ctx.userId });
const uuid = new ParseUUIDPipe({ version: undefined, errorHttpStatusCode: HttpStatus.NOT_FOUND });

/** The products a location sells (FEAT-025 P1; register DR-164). Reading needs giftcard.read, changing giftcard.manage. */
@Controller('orgs/:orgId/locations/:locationId/gift-card-products')
export class GiftCardProductsController {
  constructor(@Inject(GiftCardsService) private readonly giftCards: GiftCardsService) {}

  @Get()
  @RequirePermission('giftcard.read')
  list(@Ctx() ctx: RequestContext): Promise<GiftCardProductList> {
    return this.giftCards.listProducts(ctx.scope);
  }

  @Post()
  @RequirePermission('giftcard.manage')
  create(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(CreateGiftCardProductRequest)) body: CreateGiftCardProductRequest,
  ): Promise<GiftCardProduct> {
    return this.giftCards.createProduct(ctx.scope, body, staff(ctx));
  }

  @Put(':productId')
  @RequirePermission('giftcard.manage')
  update(
    @Ctx() ctx: RequestContext,
    @Param('productId', uuid) id: string,
    @Body(new ZodBody(UpdateGiftCardProductRequest)) body: UpdateGiftCardProductRequest,
  ): Promise<GiftCardProduct> {
    return this.giftCards.updateProduct(ctx.scope, id, body, staff(ctx));
  }

  @Post(':productId/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('giftcard.manage')
  archive(
    @Ctx() ctx: RequestContext,
    @Param('productId', uuid) id: string,
    @Body(new ZodBody(ArchiveGiftCardProductRequest)) body: ArchiveGiftCardProductRequest,
  ): Promise<GiftCardProduct> {
    return this.giftCards.archiveProduct(ctx.scope, id, body, staff(ctx));
  }

  /** DR-174 h: the reservation type this location linked to a shared package, and whether HQ allows it. */
  @Get(':productId/reservation-type')
  @RequirePermission('giftcard.manage')
  typeLink(@Ctx() ctx: RequestContext, @Param('productId', uuid) id: string): Promise<GiftCardProductTypeLink> {
    return this.giftCards.typeLink(ctx.scope, id);
  }

  /** DR-174 h: link one of this location's own active types to a shared package, or none. */
  @Put(':productId/reservation-type')
  @RequirePermission('giftcard.manage')
  updateTypeLink(
    @Ctx() ctx: RequestContext,
    @Param('productId', uuid) id: string,
    @Body(new ZodBody(UpdateGiftCardProductTypeLinkRequest)) body: UpdateGiftCardProductTypeLinkRequest,
  ): Promise<GiftCardProductTypeLink> {
    return this.giftCards.updateTypeLink(ctx.scope, id, body, staff(ctx));
  }
}

/**
 * HQ's shared products (register DR-171 d): valid in every location of the
 * organisation. An organisation route, so only an organisation-wide grant of
 * giftcard.manage reaches it; with no location in scope the service writes
 * location_id NULL, and a location reads them but cannot change them.
 */
@Controller('orgs/:orgId/gift-card-products')
export class SharedGiftCardProductsController {
  constructor(@Inject(GiftCardsService) private readonly giftCards: GiftCardsService) {}

  @Get()
  @RequirePermission('giftcard.manage')
  list(@Ctx() ctx: RequestContext): Promise<GiftCardProductList> {
    return this.giftCards.listProducts(ctx.scope);
  }

  @Post()
  @RequirePermission('giftcard.manage')
  create(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(CreateGiftCardProductRequest)) body: CreateGiftCardProductRequest,
  ): Promise<GiftCardProduct> {
    return this.giftCards.createProduct(ctx.scope, body, staff(ctx));
  }

  @Put(':productId')
  @RequirePermission('giftcard.manage')
  update(
    @Ctx() ctx: RequestContext,
    @Param('productId', uuid) id: string,
    @Body(new ZodBody(UpdateGiftCardProductRequest)) body: UpdateGiftCardProductRequest,
  ): Promise<GiftCardProduct> {
    return this.giftCards.updateProduct(ctx.scope, id, body, staff(ctx));
  }

  @Post(':productId/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('giftcard.manage')
  archive(
    @Ctx() ctx: RequestContext,
    @Param('productId', uuid) id: string,
    @Body(new ZodBody(ArchiveGiftCardProductRequest)) body: ArchiveGiftCardProductRequest,
  ): Promise<GiftCardProduct> {
    return this.giftCards.archiveProduct(ctx.scope, id, body, staff(ctx));
  }
}

/** Sold cards (FEAT-025 P1; register DR-164): read, sell, look up, redeem, reverse, extend, cancel. */
@Controller('orgs/:orgId/locations/:locationId/gift-cards')
export class GiftCardsController {
  constructor(@Inject(GiftCardsService) private readonly giftCards: GiftCardsService) {}

  @Get()
  @RequirePermission('giftcard.read')
  list(
    @Ctx() ctx: RequestContext,
    @Query(new ZodBody(GiftCardListQuery)) query: GiftCardListQuery,
  ): Promise<GiftCardList> {
    return this.giftCards.list(ctx.scope, query);
  }

  @Post()
  @RequirePermission('giftcard.sell')
  @IdempotentReplay(GIFT_CARD_SALE_REPLAY)
  sell(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(SellGiftCardRequest)) body: z.output<typeof SellGiftCardRequest>,
  ): Promise<SoldGiftCard> {
    return this.giftCards.sell(ctx.scope, body, staff(ctx));
  }

  /** A POST so the code travels in the body, never in a URL or an access log. */
  @Post('lookup')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('giftcard.redeem')
  lookup(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(LookupGiftCardRequest)) body: z.output<typeof LookupGiftCardRequest>,
  ): Promise<GiftCardDetail> {
    return this.giftCards.lookup(ctx.scope, body);
  }

  @Get(':giftCardId')
  @RequirePermission('giftcard.read')
  get(@Ctx() ctx: RequestContext, @Param('giftCardId', uuid) id: string): Promise<GiftCardDetail> {
    return this.giftCards.get(ctx.scope, id);
  }

  @Post(':giftCardId/redemptions')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('giftcard.redeem')
  redeem(
    @Ctx() ctx: RequestContext,
    @Param('giftCardId', uuid) id: string,
    @Body(new ZodBody(RedeemGiftCardRequest)) body: z.output<typeof RedeemGiftCardRequest>,
  ): Promise<GiftCardDetail> {
    return this.giftCards.redeem(ctx.scope, id, body, staff(ctx));
  }

  @Post(':giftCardId/reversals')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('giftcard.redeem')
  reverse(
    @Ctx() ctx: RequestContext,
    @Param('giftCardId', uuid) id: string,
    @Body(new ZodBody(ReverseGiftCardEntryRequest)) body: ReverseGiftCardEntryRequest,
  ): Promise<GiftCardDetail> {
    return this.giftCards.reverse(ctx.scope, id, body, staff(ctx));
  }

  @Post(':giftCardId/extend')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('giftcard.adjust')
  extend(
    @Ctx() ctx: RequestContext,
    @Param('giftCardId', uuid) id: string,
    @Body(new ZodBody(ExtendGiftCardRequest)) body: z.output<typeof ExtendGiftCardRequest>,
  ): Promise<GiftCardDetail> {
    return this.giftCards.extend(ctx.scope, id, body, staff(ctx));
  }

  @Post(':giftCardId/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('giftcard.adjust')
  cancel(
    @Ctx() ctx: RequestContext,
    @Param('giftCardId', uuid) id: string,
    @Body(new ZodBody(CancelGiftCardRequest)) body: CancelGiftCardRequest,
  ): Promise<GiftCardDetail> {
    return this.giftCards.cancel(ctx.scope, id, body, staff(ctx));
  }

  /** Slice 3 (DR-170): release a reserved package, for example after a no-show. */
  @Post(':giftCardId/claims/:claimId/release')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('giftcard.redeem')
  releaseClaim(
    @Ctx() ctx: RequestContext,
    @Param('giftCardId', uuid) id: string,
    @Param('claimId', uuid) claimId: string,
    @Body(new ZodBody(ReleaseGiftCardClaimRequest)) body: ReleaseGiftCardClaimRequest,
  ): Promise<GiftCardDetail> {
    return this.giftCards.releaseClaim(ctx.scope, id, claimId, body, staff(ctx));
  }

  // FEAT-025 P1 slice 2 (DR-168): the voucher.
  @Post(':giftCardId/voucher-email')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermission('giftcard.sell')
  resendVoucher(
    @Ctx() ctx: RequestContext,
    @Param('giftCardId', uuid) id: string,
    @Body(new ZodBody(ResendGiftCardVoucherRequest)) _body: ResendGiftCardVoucherRequest,
  ): Promise<GiftCardVoucherQueued> {
    return this.giftCards.resendVoucher(ctx.scope, id, staff(ctx));
  }

  @Get(':giftCardId/voucher.pdf')
  @RequirePermission('giftcard.sell')
  async voucherPdf(
    @Ctx() ctx: RequestContext,
    @Param('giftCardId', uuid) id: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const pdf = await this.giftCards.voucherPdf(ctx.scope, id, staff(ctx));
    // It shows a bearer code: never cached, never sniffed, a download.
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    response.setHeader('Content-Disposition', `attachment; filename="${pdf.name}"`);
    return new StreamableFile(pdf.bytes, { type: 'application/pdf', length: pdf.bytes.length });
  }
}

/** Slice 3 (DR-170): the gift card line of the reservation editor (giftcard.read). */
@Controller('orgs/:orgId/locations/:locationId/reservations/:reservationId/gift-card')
export class ReservationGiftCardController {
  constructor(@Inject(GiftCardsService) private readonly giftCards: GiftCardsService) {}

  @Get()
  @RequirePermission('giftcard.read')
  line(
    @Ctx() ctx: RequestContext,
    @Param('reservationId', uuid) reservationId: string,
  ): Promise<ReservationGiftCardLine> {
    return this.giftCards.reservationLine(ctx.scope, reservationId);
  }
}
