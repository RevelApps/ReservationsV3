import { Inject, Injectable } from '@nestjs/common';
import type { Locale } from '@guestit/contracts';
import { JobQueue } from '@guestit/backend';
import { currentCorrelationId } from '@guestit/observability/node';
import type { Transaction } from 'kysely';
import type { DB } from '../../database/db.generated';

/**
 * Emails queued in the same transaction as the change that causes them
 * (block B05; register DR-40). The worker delivers them from block B07 (to the
 * mail catcher locally) and the provider of block B22 in production. A row
 * names a template, a locale and a user — never a token or a text: the
 * password-reset token is minted when the email is sent
 * (LinkTokens.issue; for invitations with the membership, block B06), so it
 * is never stored in clear, and the text
 * comes from the locale files at sending time.
 *
 * The delivery job is enqueued in the same transaction as the row (block
 * B07): a rolled-back change sends nothing, a committed one is sent at least
 * once by the worker (EmailDelivery, @guestit/backend).
 */
export type EmailTemplate =
  | 'account_locked'
  | 'password_reset'
  | 'invitation'
  | 'registration_exists'
  | 'registration_access_request'
  | 'login_code';

/** A sign-up's verification link goes to the registration's address: there is no user yet (block B28a). */
export type RegistrationEmailTemplate = 'registration_verify';

@Injectable()
export class EmailOutbox {
  constructor(@Inject(JobQueue) private readonly jobs: JobQueue | null) {}

  async enqueue(
    trx: Transaction<DB>,
    email:
      | {
          userId: string;
          template: EmailTemplate;
          locale: Locale;
          membershipId?: string;
          challengeId?: string;
          /** The sign-up an access request is about (registration_access_request). */
          registrationId?: string;
        }
      | { registrationId: string; template: RegistrationEmailTemplate; locale: Locale },
    at: Date,
  ): Promise<void> {
    if (!this.jobs) throw new Error('the job queue is not configured (DATABASE_URL)');
    const row = await trx
      .insertInto('email_outbox')
      .values({
        user_id: 'userId' in email ? email.userId : null,
        registration_id: email.registrationId ?? null,
        template: email.template,
        locale: email.locale,
        membership_id: 'membershipId' in email ? (email.membershipId ?? null) : null,
        challenge_id: 'challengeId' in email ? (email.challengeId ?? null) : null,
        created_at: at,
        correlation_id: currentCorrelationId() ?? null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await this.jobs.enqueue(trx, 'emailDeliver', { payload: { outboxId: row.id }, singletonKey: row.id });
  }
}
