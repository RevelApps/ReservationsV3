import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  isOptOut,
  MESSAGING_SIGNATURE_TOLERANCE_SECONDS,
  type MessagingDeliveryEvent,
  type MessagingInboundEvent,
  MessagingProviderName,
  MessagingWebhookEvent,
  type MessagingWebhookResult,
} from '@guestit/contracts';
import { type MessagingProvider, recordSmsUsage, reportedProviders } from '@guestit/backend';
import { sql } from 'kysely';
import { ApiError } from '../../../common/api-error';
import { Clock } from '../../../common/clock';
import { DATABASE } from '../../../database/database.module';
import type { Database } from '../../../database/database';
import { AuditWriter, SYSTEM_ACTOR } from '../../audit/audit-writer';
import { ScopedRepository } from '../../tenancy/scoped-repository';
import {
  MESSAGING,
  messagingSignature,
  messagingSignatureMatches,
  type MessagingSetup,
  messagingUnavailable,
} from './messaging.config';

export interface SignedWebhook {
  provider: string;
  timestamp: string | undefined;
  signature: string | undefined;
  rawBody: string;
  body: unknown;
}

const result = (
  eventId: string,
  outcome: MessagingWebhookResult['outcome'],
  reason: MessagingWebhookResult['reason'] = null,
): MessagingWebhookResult => ({ eventId, outcome, reason });

/**
 * The messaging providers' webhook (block B36; SYS-001, SYS-005; decision
 * T15; registers DR-06, DR-100). A provider posts one event per request,
 * signed with the webhook secret:
 *
 * - a delivery report updates the message's status (`delivered` or
 *   `undelivered`) if it is newer than what is known, and an SMS's billable
 *   segments go into the location's usage ledger once per message;
 * - an SMS reply that is an opt-out word withdraws SMS consent for every
 *   guest profile with that number (a consent event, DR-100 b);
 * - any other SMS reply goes into the guest's conversation (FEAT-017; DR-155).
 *
 * Each event is recorded once per tenant and provider event id; a repeated
 * delivery changes nothing again. A webhook never touches a reservation.
 */
@Injectable()
export class MessagingWebhookService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(MESSAGING) private readonly setup: MessagingSetup,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    super(database);
  }

  async receive(webhook: SignedWebhook): Promise<MessagingWebhookResult> {
    const { provider: configured, webhookSecret } = this.setup;
    if (!configured || !webhookSecret) throw messagingUnavailable();
    const provider = MessagingProviderName.safeParse(webhook.provider);
    if (!provider.success || provider.data !== configured) throw ApiError.notFound();
    const failure = this.authenticate(webhookSecret, webhook);
    if (failure) {
      await this.db.transaction().execute((trx) =>
        this.audit.platform(
          trx,
          {
            action: 'integration.messaging_webhook_rejected',
            actorType: 'anonymous',
            entityType: 'messaging_provider',
            after: { provider: configured, reason: failure },
          },
          this.clock.now(),
        ),
      );
      throw new ApiError(
        HttpStatus.UNAUTHORIZED,
        'auth',
        'MESSAGING_SIGNATURE_INVALID',
        'The webhook signature is missing, expired or wrong.',
      );
    }
    // The simulated provider sends the normalised model; a real provider's mapper goes here (DR-06).
    const parsed = MessagingWebhookEvent.safeParse(webhook.body);
    if (!parsed.success) {
      throw ApiError.validation(
        parsed.error.issues.slice(0, 20).map((issue) => ({
          field: issue.path.map(String).join('.') || 'event',
          code: 'invalid',
        })),
      );
    }
    const event = parsed.data;
    return event.type === 'delivery' ? this.delivery(configured, event) : this.inbound(configured, event);
  }

  private authenticate(secret: string, webhook: SignedWebhook): 'missing' | 'expired' | 'mismatch' | null {
    if (!webhook.timestamp || !webhook.signature || !/^\d{1,12}$/.test(webhook.timestamp)) return 'missing';
    const age = Math.abs(this.clock.now().getTime() / 1000 - Number(webhook.timestamp));
    if (age > MESSAGING_SIGNATURE_TOLERANCE_SECONDS) return 'expired';
    const expected = messagingSignature(secret, webhook.timestamp, webhook.rawBody);
    return messagingSignatureMatches(expected, webhook.signature) ? null : 'mismatch';
  }

  /** A delivery report: the message's status, and an SMS's segments in the usage ledger. */
  async delivery(provider: MessagingProvider, event: MessagingDeliveryEvent): Promise<MessagingWebhookResult> {
    const { rows } = await sql<{ organisation_id: string; location_id: string; notification_id: string }>`
      SELECT * FROM app_notification_by_provider_message(${reportedProviders(provider, event.channel)}::text[],
        ${event.channel}, ${event.messageId})`.execute(this.db);
    const match = rows[0];
    if (!match) return result(event.id, 'ignored', 'unknown_message');
    const scope = { organisationId: match.organisation_id, locationId: match.location_id };
    const now = this.clock.now();
    const occurredAt = new Date(event.occurredAt);
    return this.inScope(scope, async (trx) => {
      // The message is locked first, so two deliveries of one event run one after the other.
      const message = await trx
        .selectFrom('notification')
        .select(['id', 'status', 'delivered_at', 'segments'])
        .where('location_id', '=', scope.locationId)
        .where('id', '=', match.notification_id)
        .forUpdate()
        .executeTakeFirstOrThrow();
      const newer =
        message.status === 'sent' ||
        ((message.status === 'delivered' || message.status === 'undelivered') &&
          message.delivered_at !== null &&
          occurredAt.getTime() > new Date(message.delivered_at).getTime());
      const segments = event.channel === 'sms' && event.segments && message.segments === null ? event.segments : null;
      const applied = newer || segments !== null;
      const recorded = await trx
        .insertInto('delivery_event')
        .values({
          organisation_id: scope.organisationId,
          location_id: scope.locationId,
          provider,
          provider_event_id: event.id,
          kind: 'delivery',
          channel: event.channel,
          notification_id: message.id,
          status: event.status,
          segments: event.segments ?? null,
          error_code: event.errorCode ?? null,
          outcome: applied ? 'applied' : 'ignored',
          reason: applied ? null : 'not_newer',
          occurred_at: occurredAt,
          received_at: now,
        })
        .onConflict((oc) => oc.columns(['organisation_id', 'provider', 'provider_event_id']).doNothing())
        .returning('id')
        .executeTakeFirst();
      if (!recorded) return result(event.id, 'duplicate');
      if (newer) {
        await trx
          .updateTable('notification')
          .set({
            status: event.status === 'delivered' ? 'delivered' : 'undelivered',
            delivered_at: occurredAt,
            error_code: event.status === 'failed' ? (event.errorCode ?? 'undelivered') : null,
          })
          .where('location_id', '=', scope.locationId)
          .where('id', '=', message.id)
          .execute();
      }
      if (segments !== null) {
        await trx
          .updateTable('notification')
          .set({ segments })
          .where('location_id', '=', scope.locationId)
          .where('id', '=', message.id)
          .execute();
        await recordSmsUsage(trx, scope, { occurredAt, segments }, now);
      }
      return applied ? result(event.id, 'applied') : result(event.id, 'ignored', 'not_newer');
    });
  }

  /**
   * FEAT-017, FEAT-014 item 7 (DR-145, DR-155): any other text a guest sends
   * goes into their conversation at the location of their latest reservation
   * in each organisation that knows the number. No reservation, no location:
   * ignored. A repeated delivery stores nothing again.
   */
  private async message(provider: string, event: MessagingInboundEvent): Promise<MessagingWebhookResult> {
    const body = event.text.trim();
    if (body === '') return result(event.id, 'ignored', 'no_guest');
    const { rows } = await sql<{ organisation_id: string; guest_id: string }>`
      SELECT * FROM app_guests_with_phone(${event.from})`.execute(this.db);
    if (rows.length === 0) return result(event.id, 'ignored', 'no_guest');
    const byOrganisation = new Map<string, string[]>();
    for (const row of rows)
      byOrganisation.set(row.organisation_id, [...(byOrganisation.get(row.organisation_id) ?? []), row.guest_id]);
    const now = this.clock.now();
    const outcomes: ('applied' | 'duplicate' | 'none')[] = [];
    for (const [organisationId, guestIds] of byOrganisation) {
      outcomes.push(
        await this.inScope({ organisationId }, async (trx) => {
          const latest = await trx
            .selectFrom('reservation')
            .select(['id', 'location_id', 'guest_id'])
            .where('organisation_id', '=', organisationId)
            .where('guest_id', 'in', guestIds)
            .orderBy('start_at', 'desc')
            .orderBy('id', 'desc')
            .executeTakeFirst();
          if (!latest || !latest.guest_id) return 'none' as const;
          const stored = await trx
            .insertInto('guest_message')
            .values({
              organisation_id: organisationId,
              location_id: latest.location_id,
              guest_id: latest.guest_id,
              reservation_id: latest.id,
              direction: 'in',
              channel: 'sms',
              body: body.slice(0, 2000),
              address: event.from,
              provider,
              provider_event_id: event.id,
              occurred_at: new Date(event.occurredAt),
            })
            .onConflict((oc) => oc.columns(['organisation_id', 'provider', 'provider_event_id']).doNothing())
            .returning('id')
            .executeTakeFirst();
          if (!stored) return 'duplicate' as const;
          await this.audit.tenant(
            trx,
            {
              organisationId,
              locationId: latest.location_id,
              ...SYSTEM_ACTOR,
              action: 'guest.message_received',
              entityType: 'guest',
              entityId: latest.guest_id,
              after: { channel: 'sms', messageId: stored.id },
            },
            now,
          );
          return 'applied' as const;
        }),
      );
    }
    if (outcomes.includes('applied')) return result(event.id, 'applied');
    if (outcomes.every((outcome) => outcome === 'duplicate')) return result(event.id, 'duplicate');
    return result(event.id, 'ignored', 'no_reservation');
  }

  /** An SMS reply: an opt-out word withdraws SMS consent for the number's guest profiles (DR-100 b). */
  async inbound(provider: string, event: MessagingInboundEvent): Promise<MessagingWebhookResult> {
    if (!isOptOut(event.text)) return this.message(provider, event);
    const { rows } = await sql<{ organisation_id: string; guest_id: string }>`
      SELECT * FROM app_guests_with_phone(${event.from})`.execute(this.db);
    if (rows.length === 0) return result(event.id, 'ignored', 'no_guest');
    const byOrganisation = new Map<string, string[]>();
    for (const row of rows)
      byOrganisation.set(row.organisation_id, [...(byOrganisation.get(row.organisation_id) ?? []), row.guest_id]);
    const now = this.clock.now();
    const occurredAt = new Date(event.occurredAt);
    const outcomes: MessagingWebhookResult['outcome'][] = [];
    for (const [organisationId, guestIds] of byOrganisation) {
      outcomes.push(
        await this.inScope({ organisationId }, async (trx) => {
          // The guests are locked first, so two deliveries of one reply run one after the other.
          await trx
            .selectFrom('guest')
            .select('id')
            .where('organisation_id', '=', organisationId)
            .where('id', 'in', guestIds)
            .orderBy('id')
            .forUpdate()
            .execute();
          const latest = await trx
            .selectFrom('consent_event')
            .select(['guest_id', 'granted', 'occurred_at'])
            .where('organisation_id', '=', organisationId)
            .where('guest_id', 'in', guestIds)
            .where('kind', '=', 'sms')
            // DR-194 (j), the lead 2026-12-21: the STOP binds the number it came from; a profile's no for another
            // number does not stand in for it.
            .where('phone_key', '=', sql<string>`consent_phone_key(${event.from})`)
            .orderBy('occurred_at', 'desc')
            .orderBy('id', 'desc')
            .execute();
          const withdraw = guestIds.filter((id) => latest.find((row) => row.guest_id === id)?.granted !== false);
          const recorded = await trx
            .insertInto('delivery_event')
            .values({
              organisation_id: organisationId,
              location_id: null,
              provider,
              provider_event_id: event.id,
              kind: 'inbound',
              channel: 'sms',
              notification_id: null,
              status: 'opt_out',
              outcome: withdraw.length > 0 ? 'applied' : 'ignored',
              reason: withdraw.length > 0 ? null : 'already_opted_out',
              occurred_at: occurredAt,
              received_at: now,
            })
            .onConflict((oc) => oc.columns(['organisation_id', 'provider', 'provider_event_id']).doNothing())
            .returning('id')
            .executeTakeFirst();
          if (!recorded) return 'duplicate' as const;
          for (const guestId of withdraw) {
            await trx
              .insertInto('consent_event')
              .values({
                organisation_id: organisationId,
                guest_id: guestId,
                kind: 'sms',
                granted: false,
                source: 'guest',
                recorded_by: null,
                occurred_at: occurredAt,
                // DR-194 (j), Codex review of 9ce42f96: the number the STOP came from.
                phone_key: sql<string>`consent_phone_key(${event.from})`,
              })
              .execute();
            await this.audit.tenant(
              trx,
              {
                organisationId,
                ...SYSTEM_ACTOR,
                action: 'guest.consent_withdrawn',
                entityType: 'guest',
                entityId: guestId,
                after: { kind: 'sms', granted: false, source: 'guest' },
              },
              now,
            );
          }
          return withdraw.length > 0 ? ('applied' as const) : ('ignored' as const);
        }),
      );
    }
    if (outcomes.includes('applied')) return result(event.id, 'applied');
    if (outcomes.every((outcome) => outcome === 'duplicate')) return result(event.id, 'duplicate');
    return result(event.id, 'ignored', 'already_opted_out');
  }
}
