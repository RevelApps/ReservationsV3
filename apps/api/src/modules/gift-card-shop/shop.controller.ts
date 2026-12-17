import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  CreateGiftCardOrderRequest,
  GIFT_CARD_ORDER_TOKEN_PATTERN,
  type GiftCardCheckout,
  type GiftCardDetail,
  type GiftCardShopSettings,
  type LocationPaymentSettings,
  type PublicGiftCardOrder,
  type PublicShop,
  RefundGiftCardRequest,
  SimulateGiftCardPaymentRequest,
  UpdateGiftCardShopRequest,
  UpdateLocationPaymentSettingsRequest,
} from '@guestit/contracts';
import type { Response } from 'express';
import type { z } from 'zod';
import { ApiError } from '../../common/api-error';
import { ZodBody } from '../../common/zod-body';
import type { AuditActor } from '../audit/audit-writer';
import { IdempotentReplay } from '../idempotency/idempotency';
import {
  PaymentExchangeGuard,
  PublicBookingGuard,
  PublicKindOf,
  type PublicScope,
  PublicScoped,
} from '../public-booking/public-scope';
import { Public, RequirePermission } from '../tenancy/access';
import { Auth, type AuthContext, Ctx, type RequestContext } from '../tenancy/request-context';
import { GIFT_CARD_ORDER_REPLAY, GiftCardShopService } from './shop.service';

const staff = (ctx: RequestContext): AuditActor => ({ actorType: 'staff', actorId: ctx.userId });

/** An id that is not a UUID is answered like an unknown one (404). */
const ParseUUIDPipe404 = new ParseUUIDPipe({ version: undefined, errorHttpStatusCode: HttpStatus.NOT_FOUND });

/** A malformed token is answered like an unknown one (404). */
function orderToken(token: string): string {
  if (!GIFT_CARD_ORDER_TOKEN_PATTERN.test(token)) throw ApiError.notFound();
  return token;
}

/**
 * The public online shop (FEAT-025 P2; ADR 0020, Proposed): the booking
 * page's slug is the scope, every route is rate limited before its lookup,
 * writes take an Idempotency-Key, orders ask a captcha on abuse.
 */
@Controller('public/shop/:slug')
@Public()
@UseGuards(PublicBookingGuard)
export class PublicShopController {
  constructor(@Inject(GiftCardShopService) private readonly shop: GiftCardShopService) {}

  @Get()
  @PublicKindOf('shop_view')
  view(@PublicScoped() scope: PublicScope): Promise<PublicShop> {
    return this.shop.publicShop(scope);
  }

  @Post('orders')
  @PublicKindOf('shop_order')
  @IdempotentReplay(GIFT_CARD_ORDER_REPLAY)
  order(
    @PublicScoped() scope: PublicScope,
    @Param('slug') slug: string,
    @Body(new ZodBody(CreateGiftCardOrderRequest)) body: z.output<typeof CreateGiftCardOrderRequest>,
    @Res({ passthrough: true }) response: Response,
  ): Promise<GiftCardCheckout> {
    response.setHeader('Cache-Control', 'no-store');
    return this.shop.createOrder(scope, slug, body);
  }

  @Get('orders/:orderToken')
  @PublicKindOf('shop_status')
  status(
    @PublicScoped() scope: PublicScope,
    @Param('orderToken') token: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PublicGiftCardOrder> {
    response.setHeader('Cache-Control', 'no-store');
    return this.shop.publicOrder(scope, orderToken(token));
  }

  @Post('orders/:orderToken/simulate')
  @HttpCode(HttpStatus.OK)
  @PublicKindOf('shop_status')
  simulate(
    @PublicScoped() scope: PublicScope,
    @Param('orderToken') token: string,
    @Body(new ZodBody(SimulateGiftCardPaymentRequest)) body: SimulateGiftCardPaymentRequest,
  ): Promise<PublicGiftCardOrder> {
    return this.shop.simulate(scope, orderToken(token), body.outcome);
  }
}

/**
 * PAY.'s exchange call (FEAT-025 P2; ADR 0020). Server to server: no
 * session, no CSRF, no Idempotency-Key (a repeat is harmless by the order's
 * state). Only an order id is read from the body (JSON or form) or the query;
 * the status is asked from PAY. before anything changes.
 */
@Controller('public/payments/paynl/exchange')
@Public()
@UseGuards(PaymentExchangeGuard)
export class PaymentExchangeController {
  constructor(@Inject(GiftCardShopService) private readonly shop: GiftCardShopService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  @Header('Content-Type', 'text/plain; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  @PublicKindOf('payment_exchange')
  receive(@Body() body: unknown, @Query() query: unknown): Promise<string> {
    return this.shop.exchange('paynl', body, query);
  }
}

/** The location's shop switch (staff): reading needs giftcard.read, changing giftcard.manage. */
@Controller('orgs/:orgId/locations/:locationId/gift-card-shop')
export class GiftCardShopSettingsController {
  constructor(@Inject(GiftCardShopService) private readonly shop: GiftCardShopService) {}

  @Get()
  @RequirePermission('giftcard.read')
  get(@Ctx() ctx: RequestContext): Promise<GiftCardShopSettings> {
    return this.shop.settings(ctx.scope);
  }

  @Put()
  @RequirePermission('giftcard.manage')
  update(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(UpdateGiftCardShopRequest)) body: UpdateGiftCardShopRequest,
  ): Promise<GiftCardShopSettings> {
    return this.shop.updateSettings(ctx.scope, body, staff(ctx));
  }
}

/**
 * Guestit Admin: a location's PAY. sales location (DR-171 j). It decides where
 * guests' money goes, so it is a platform route — `trial.convert`, held only by
 * `platform_admin` (the commercial permission; DR-100) — never the
 * restaurant's `giftcard.manage`; the write needs step-up, is version-checked
 * and audited.
 */
@Controller('admin/locations/:locationId/payment-settings')
export class AdminPaymentSettingsController {
  constructor(@Inject(GiftCardShopService) private readonly shop: GiftCardShopService) {}

  @Get()
  @RequirePermission('trial.convert', { platform: true })
  get(@Param('locationId', ParseUUIDPipe404) locationId: string): Promise<LocationPaymentSettings> {
    return this.shop.paymentSettings(locationId);
  }

  @Put()
  @RequirePermission('trial.convert', { platform: true, stepUp: true })
  update(
    @Auth() auth: AuthContext,
    @Param('locationId', ParseUUIDPipe404) locationId: string,
    @Body(new ZodBody(UpdateLocationPaymentSettingsRequest)) body: UpdateLocationPaymentSettingsRequest,
  ): Promise<LocationPaymentSettings> {
    return this.shop.updatePaymentSettings(locationId, body, auth.userId);
  }
}

/** The refund of a card bought online (giftcard.adjust); next to the card routes, served by the shop. */
@Controller('orgs/:orgId/locations/:locationId/gift-cards')
export class GiftCardRefundController {
  constructor(@Inject(GiftCardShopService) private readonly shop: GiftCardShopService) {}

  @Post(':giftCardId/refund')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('giftcard.adjust')
  refund(
    @Ctx() ctx: RequestContext,
    @Param('giftCardId', new ParseUUIDPipe({ version: undefined, errorHttpStatusCode: HttpStatus.NOT_FOUND }))
    id: string,
    @Body(new ZodBody(RefundGiftCardRequest)) body: RefundGiftCardRequest,
  ): Promise<GiftCardDetail> {
    return this.shop.refund(ctx.scope, id, body, staff(ctx));
  }
}
