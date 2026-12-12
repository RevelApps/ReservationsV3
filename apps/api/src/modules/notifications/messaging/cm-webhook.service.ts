import { Inject, Injectable } from '@nestjs/common';
import { CmInboundMessage, CmStatusReport, type CmWebhookResponse } from '@guestit/contracts';
import {
  cmInboundEvent,
  cmIpAllowed,
  cmStatusEvents,
  cmTokenMatches,
  type CmWebhookSetup,
  type MessagingSetup,
} from '@guestit/backend';
import { ApiError } from '../../../common/api-error';
import { Clock } from '../../../common/clock';
import { DATABASE } from '../../../database/database.module';
import type { Database } from '../../../database/database';
import { AuditWriter } from '../../audit/audit-writer';
import { MESSAGING } from './messaging.config';
import { MessagingWebhookService } from './messaging-webhook.service';

export const CM_WEBHOOK = Symbol('CM_WEBHOOK');

export interface CmCallback {
  kind: 'status' | 'inbound';
  token: string | undefined;
  ip: string | null;
  body: unknown;
}

/**
 * CM.com's status reports and replies (FEAT-026 P3, part B; DR-177). Only
 * while CM.com is the provider (MESSAGING_PROVIDER=cm) and CM_WEBHOOK_TOKEN is
 * set; otherwise, with a wrong token or from outside CM_WEBHOOK_ALLOWED_IPS,
 * the route answers 404 like any unknown path (a refusal is audited, never
 * with the token). The events are applied by the one webhook path
 * (MessagingWebhookService): the message status, and an opt-out word as the
 * withdrawal of SMS consent (B36). Every valid callback answers 200 with what
 * became of each event, so CM.com stops retrying; a repeat changes nothing.
 */
@Injectable()
export class CmWebhookService {
  constructor(
    @Inject(DATABASE) private readonly database: Database | null,
    @Inject(MESSAGING) private readonly messaging: MessagingSetup,
    @Inject(CM_WEBHOOK) private readonly setup: CmWebhookSetup,
    @Inject(MessagingWebhookService) private readonly webhooks: MessagingWebhookService,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  async receive(callback: CmCallback): Promise<CmWebhookResponse> {
    const expected = this.setup.token;
    const cm = this.messaging.cm;
    if (this.messaging.provider !== 'cm' || !cm || !expected) throw ApiError.notFound();
    if (!cmTokenMatches(expected, callback.token)) return this.refuse('token');
    if (!cmIpAllowed(this.setup.allowedIps, callback.ip)) return this.refuse('ip');
    const now = this.clock.now();
    if (callback.kind === 'status') {
      const report = CmStatusReport.safeParse(callback.body);
      if (!report.success) throw invalid(report.error.issues);
      const results = [];
      for (const event of cmStatusEvents(report.data, now)) results.push(await this.webhooks.delivery('cm', event));
      return { results };
    }
    const message = CmInboundMessage.safeParse(callback.body);
    if (!message.success) throw invalid(message.error.issues);
    const event = cmInboundEvent(message.data, cm.sender, now);
    return { results: event ? [await this.webhooks.inbound('cm', event)] : [] };
  }

  private async refuse(reason: 'token' | 'ip'): Promise<never> {
    if (!this.database) throw new Error('DATABASE_URL is not configured');
    await this.database.transaction().execute((trx) =>
      this.audit.platform(
        trx,
        {
          action: 'integration.messaging_webhook_rejected',
          actorType: 'anonymous',
          entityType: 'messaging_provider',
          after: { provider: 'cm', reason },
        },
        this.clock.now(),
      ),
    );
    throw ApiError.notFound();
  }
}

function invalid(issues: readonly { path: readonly PropertyKey[] }[]): ApiError {
  return ApiError.validation(
    issues.slice(0, 20).map((issue) => ({ field: issue.path.map(String).join('.') || 'body', code: 'invalid' })),
  );
}
