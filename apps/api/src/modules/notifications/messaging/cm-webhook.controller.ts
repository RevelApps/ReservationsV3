import {
  Body,
  type CanActivate,
  Controller,
  type ExecutionContext,
  Header,
  HttpCode,
  HttpStatus,
  Inject,
  Injectable,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { CmWebhookResponse } from '@guestit/contracts';
import type { Request, Response } from 'express';
import { ApiError } from '../../../common/api-error';
import { PublicAbuseGuard } from '../../public-booking/public-abuse';
import { Public } from '../../tenancy/access';
import { CmWebhookService } from './cm-webhook.service';

/**
 * The public rate limit of CM.com's callbacks (kind `cm_webhook`, per IP),
 * before the token is checked. Server to server: no session, no CSRF, no
 * Idempotency-Key (a repeat is a duplicate by its event id).
 */
@Injectable()
export class CmWebhookRateLimit implements CanActivate {
  constructor(@Inject(PublicAbuseGuard) private readonly abuse: PublicAbuseGuard) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    try {
      await this.abuse.admit('cm_webhook', request.ip ?? null, null);
    } catch (error) {
      if (error instanceof ApiError && error.status === HttpStatus.TOO_MANY_REQUESTS) {
        context.switchToHttp().getResponse<Response>().setHeader('Retry-After', '600');
      }
      throw error;
    }
    return true;
  }
}

/**
 * CM.com's status reports and incoming SMS (FEAT-026 P3, part B; DR-177).
 * The secret token in the path authenticates CM.com (it signs nothing); the
 * request log shows `/integrations/cm/:token/…`.
 */
@Controller('integrations/cm/:token')
@Public()
@UseGuards(CmWebhookRateLimit)
export class CmWebhookController {
  constructor(@Inject(CmWebhookService) private readonly cm: CmWebhookService) {}

  @Post('status')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  status(@Param('token') token: string, @Req() request: Request, @Body() body: unknown): Promise<CmWebhookResponse> {
    return this.cm.receive({ kind: 'status', token, ip: request.ip ?? null, body });
  }

  @Post('inbound')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  inbound(@Param('token') token: string, @Req() request: Request, @Body() body: unknown): Promise<CmWebhookResponse> {
    return this.cm.receive({ kind: 'inbound', token, ip: request.ip ?? null, body });
  }
}
