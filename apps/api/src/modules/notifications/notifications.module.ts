import { Global, Module } from '@nestjs/common';
import { JobQueue, NotificationPlanner } from '@guestit/backend';
import { AuthorizationModule } from '../authorization/authorization.module';
import { EmailOutbox } from './email-outbox';
import { NotificationAdminService } from './notification-admin.service';
import { LocationNotificationsController, OrganisationTemplatesController } from './notifications.controller';

/**
 * The email outbox (DR-40) and the guest notification intents (block B22b;
 * DR-74): one provider for every module. NotificationPlanner writes the
 * messages a change causes in that change's transaction and enqueues the ones
 * due at once; the worker sends them. The e-mail texts and the notification
 * log are read and changed here too.
 */
@Global()
@Module({
  imports: [AuthorizationModule],
  controllers: [OrganisationTemplatesController, LocationNotificationsController],
  providers: [
    EmailOutbox,
    NotificationAdminService,
    {
      provide: NotificationPlanner,
      inject: [JobQueue],
      useFactory: (queue: JobQueue | null) => new NotificationPlanner(queue),
    },
  ],
  exports: [EmailOutbox, NotificationPlanner],
})
export class NotificationsModule {}
