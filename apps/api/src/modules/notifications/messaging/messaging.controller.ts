import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
  type RawBodyRequest,
  Req,
} from '@nestjs/common';
import {
  MESSAGING_SIGNATURE_HEADER,
  MESSAGING_TIMESTAMP_HEADER,
  type MessagingWebhookResult,
  SmsUsageQuery,
  type SmsUsageReport,
} from '@guestit/contracts';
import type { Request } from 'express';
import { ApiError } from '../../../common/api-error';
import { Public, RequirePermission } from '../../tenancy/access';
import { MessagingWebhookService } from './messaging-webhook.service';
import { SmsUsageService } from './sms-usage.service';

/**
 * The messaging providers' webhook (block B36; DR-100): no session — the
 * provider's signature authenticates it. Every valid event answers `200` with
 * what became of it; a repeated delivery changes nothing again.
 */
@Controller('integrations/messaging')
@Public()
export class MessagingWebhookController {
  constructor(@Inject(MessagingWebhookService) private readonly webhooks: MessagingWebhookService) {}

  @Post(':provider/webhook')
  @HttpCode(HttpStatus.OK)
  receive(
    @Param('provider') provider: string,
    @Req() request: RawBodyRequest<Request>,
  ): Promise<MessagingWebhookResult> {
    return this.webhooks.receive({
      provider,
      timestamp: request.header(MESSAGING_TIMESTAMP_HEADER),
      signature: request.header(MESSAGING_SIGNATURE_HEADER),
      rawBody: request.rawBody?.toString('utf8') ?? '',
      body: request.body as unknown,
    });
  }
}

/**
 * The Guestit Admin console's monthly SMS usage report (block B36; SYS-005):
 * a platform route for manual invoicing, `trial.convert` (the commercial
 * permission that only `platform_admin` holds; DR-100 interpretation).
 */
@Controller('admin/sms-usage')
export class SmsUsageController {
  constructor(@Inject(SmsUsageService) private readonly usage: SmsUsageService) {}

  @Get()
  @RequirePermission('trial.convert', { platform: true })
  report(@Query() query: Record<string, unknown>): Promise<SmsUsageReport> {
    const parsed = SmsUsageQuery.safeParse(query);
    if (!parsed.success) throw ApiError.validation([{ field: 'month', code: 'invalid' }]);
    return this.usage.report(parsed.data.month);
  }
}
