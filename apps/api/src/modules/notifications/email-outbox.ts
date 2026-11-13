import { Injectable } from '@nestjs/common';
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
 */
export type EmailTemplate = 'account_locked' | 'password_reset' | 'invitation';

@Injectable()
export class EmailOutbox {
  async enqueue(
    trx: Transaction<DB>,
    email: { userId: string; template: EmailTemplate; locale: 'nl' | 'en'; membershipId?: string },
    at: Date,
  ): Promise<void> {
    await trx
      .insertInto('email_outbox')
      .values({
        user_id: email.userId,
        template: email.template,
        locale: email.locale,
        membership_id: email.membershipId ?? null,
        created_at: at,
        correlation_id: currentCorrelationId() ?? null,
      })
      .execute();
  }
}
