import { Controller, Get, Inject, Param, Res, StreamableFile, UseGuards } from '@nestjs/common';
import type { PublicVoucher } from '@guestit/contracts';
import { qrPng, voucherPageUrl } from '@guestit/backend';
import type { Response } from 'express';
import { Public } from '../tenancy/access';
import { GiftCardsService } from '../gift-cards/gift-cards.service';
import { imageHeaders } from '../widget-design/widget-assets.controller';
import { PublicKindOf, PublicScoped, type VoucherScope, VoucherTokenGuard } from './public-scope';

/**
 * The public voucher page of a gift card or package (FEAT-025 § 4; registers
 * DR-164, DR-168): the link token is the only key, the code never appears in
 * a URL or an answer. Rate limited per IP (`voucher_view`) before the lookup.
 */
@Controller('public/vouchers/:token')
@Public()
@UseGuards(VoucherTokenGuard)
export class PublicVoucherController {
  constructor(@Inject(GiftCardsService) private readonly giftCards: GiftCardsService) {}

  @Get()
  @PublicKindOf('voucher_view')
  view(@PublicScoped() scope: VoucherScope, @Res({ passthrough: true }) response: Response): Promise<PublicVoucher> {
    response.setHeader('Cache-Control', 'no-store');
    return this.giftCards.publicVoucher(scope, scope.giftCardId);
  }

  /** The QR of the page itself, for the voucher e-mail: made from the token in the path, nothing stored. */
  @Get('qr.png')
  @PublicKindOf('voucher_view')
  qr(
    @PublicScoped() _scope: VoucherScope,
    // Checked and resolved by the guard before this runs.
    @Param('token') token: string,
    @Res({ passthrough: true }) response: Response,
  ): StreamableFile {
    const png = qrPng(voucherPageUrl(process.env.PUBLIC_BOOKING_BASE_URL ?? '', token));
    response.setHeader('Cache-Control', 'private, max-age=86400');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    return new StreamableFile(png, { type: 'image/png', length: png.length });
  }

  /**
   * The design image of the voucher's product (DR-171 e), for the page and the
   * voucher e-mail: a clean widget image of the location that sold the card,
   * else 404. Like the QR it is loaded by mail clients on other sites.
   */
  @Get('image')
  @PublicKindOf('voucher_view')
  async image(
    @PublicScoped() scope: VoucherScope,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const file = await this.giftCards.publicVoucherImage(scope, scope.giftCardId);
    imageHeaders(response, 'public, max-age=86400');
    response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    return new StreamableFile(file.bytes, { type: file.contentType, length: file.bytes.length });
  }
}
