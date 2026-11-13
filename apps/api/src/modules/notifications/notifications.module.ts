import { Global, Module } from '@nestjs/common';
import { EmailOutbox } from './email-outbox';

/** The email outbox (DR-40); sending arrives with blocks B07 and B22. One provider for every module. */
@Global()
@Module({ providers: [EmailOutbox], exports: [EmailOutbox] })
export class NotificationsModule {}
