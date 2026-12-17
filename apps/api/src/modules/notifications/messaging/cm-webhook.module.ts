import { Module } from '@nestjs/common';
import { cmWebhookFromEnv } from '@guestit/backend';
import { PublicBookingModule } from '../../public-booking/public-booking.module';
import { CmWebhookController, CmWebhookRateLimit } from './cm-webhook.controller';
import { CM_WEBHOOK, CmWebhookService } from './cm-webhook.service';

/**
 * CM.com's callbacks (FEAT-026 P3, part B; DR-177): the public rate limit
 * comes from the public booking module, the webhook path (MessagingWebhookService)
 * and the messaging setup from the global notifications module.
 * CM_WEBHOOK_TOKEN and CM_WEBHOOK_ALLOWED_IPS are read once at start.
 */
@Module({
  imports: [PublicBookingModule],
  controllers: [CmWebhookController],
  providers: [
    CmWebhookService,
    CmWebhookRateLimit,
    { provide: CM_WEBHOOK, useFactory: () => cmWebhookFromEnv(process.env) },
  ],
})
export class CmWebhookModule {}
