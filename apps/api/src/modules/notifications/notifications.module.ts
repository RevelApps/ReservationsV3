import { Global, Module } from '@nestjs/common';
import { JobQueue, messagingFromEnv, type MessagingSetup, NotificationPlanner } from '@guestit/backend';
import { AuthorizationModule } from '../authorization/authorization.module';
import { EmailOutbox } from './email-outbox';
import { NotificationAdminService } from './notification-admin.service';
import { MESSAGING } from './messaging/messaging.config';
import { MessagingWebhookController, SmsUsageController } from './messaging/messaging.controller';
import { MessagingWebhookService } from './messaging/messaging-webhook.service';
import { SmsUsageService } from './messaging/sms-usage.service';
import { LocationNotificationsController, OrganisationTemplatesController } from './notifications.controller';

/**
 * The email outbox (DR-40) and the guest notification intents (block B22b;
 * DR-74): one provider for every module. NotificationPlanner writes the
 * messages a change causes in that change's transaction and enqueues the ones
 * due at once; the worker sends them. The e-mail texts and the notification
 * log are read and changed here too. Block B36 (DR-100): the messaging
 * providers' webhook, SMS queued when a provider is configured, and the
 * monthly SMS usage report.
 */
@Global()
@Module({
  imports: [AuthorizationModule],
  controllers: [
    OrganisationTemplatesController,
    LocationNotificationsController,
    MessagingWebhookController,
    SmsUsageController,
  ],
  providers: [
    EmailOutbox,
    NotificationAdminService,
    MessagingWebhookService,
    SmsUsageService,
    { provide: MESSAGING, useFactory: () => messagingFromEnv(process.env) },
    {
      provide: NotificationPlanner,
      inject: [JobQueue, MESSAGING],
      useFactory: (queue: JobQueue | null, messaging: MessagingSetup) =>
        new NotificationPlanner(queue, { sms: messaging.provider !== null }),
    },
  ],
  // FEAT-026 P3 part B: the CM.com callbacks apply their events through the one webhook path.
  exports: [EmailOutbox, NotificationPlanner, MessagingWebhookService, MESSAGING],
})
export class NotificationsModule {}
