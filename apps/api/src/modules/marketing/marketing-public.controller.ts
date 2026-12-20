import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import type { PublicUnsubscribe } from '@guestit/contracts';
import type { Response } from 'express';
import { Public } from '../tenancy/access';
import {
  CampaignImageGuard,
  type CampaignScope,
  MarketingTokenGuard,
  type MarketingScope,
  PublicKindOf,
  PublicScoped,
} from '../public-booking/public-scope';
import { imageHeaders } from '../widget-design/widget-assets.controller';
import { MarketingPublicService } from './marketing-public.service';

/**
 * Unsubscribing from a campaign e-mail (FEAT-026 § 7; DR-166). GET reads the
 * state for the page and never changes anything (link scanners open links;
 * DR-175 i, changed 2026-12-12); POST unsubscribes — the page's confirm button
 * and the mail client's one-click POST (RFC 8058, `List-Unsubscribe-Post`). No session, no
 * CSRF token and no Idempotency-Key (a mail client sends neither); repeating
 * it changes nothing.
 */
@Controller('public/unsubscribe/:token')
@Public()
@UseGuards(MarketingTokenGuard)
export class PublicUnsubscribeController {
  constructor(@Inject(MarketingPublicService) private readonly marketing: MarketingPublicService) {}

  @Get()
  @PublicKindOf('unsubscribe_view')
  view(
    @PublicScoped() scope: MarketingScope,
    @Param('token') token: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PublicUnsubscribe> {
    response.setHeader('Cache-Control', 'no-store');
    return this.marketing.view(scope, token);
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  @PublicKindOf('unsubscribe')
  unsubscribe(
    @PublicScoped() scope: MarketingScope,
    @Param('token') token: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PublicUnsubscribe> {
    response.setHeader('Cache-Control', 'no-store');
    return this.marketing.unsubscribe(scope, token);
  }
}

/** The campaign button (FEAT-026 § 8): counts the click once and redirects to the booking page with the campaign. */
@Controller('public/marketing/click/:token')
@Public()
@UseGuards(MarketingTokenGuard)
export class PublicCampaignClickController {
  constructor(@Inject(MarketingPublicService) private readonly marketing: MarketingPublicService) {}

  @Get()
  @PublicKindOf('campaign_click')
  async click(@PublicScoped() scope: MarketingScope, @Res() response: Response): Promise<void> {
    const target = await this.marketing.click(scope);
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.redirect(HttpStatus.FOUND, target);
  }
}

/** The campaign's image in the e-mail: one address per campaign, cacheable by mail providers' image proxies. */
@Controller('public/marketing/campaigns/:campaignId/image')
@Public()
@UseGuards(CampaignImageGuard)
export class PublicCampaignImageController {
  constructor(@Inject(MarketingPublicService) private readonly marketing: MarketingPublicService) {}

  @Get()
  @PublicKindOf('campaign_image')
  async image(
    @PublicScoped() scope: CampaignScope,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const file = await this.marketing.image(scope);
    imageHeaders(response, 'public, max-age=86400');
    response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    return new StreamableFile(file.bytes, { type: file.contentType, length: file.bytes.length });
  }
}
