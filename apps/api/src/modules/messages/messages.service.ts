import { Inject, Injectable } from '@nestjs/common';
import type {
  Conversation,
  ConversationList,
  ConversationThread,
  GuestMessage,
  Locale,
  MessageChannel,
} from '@guestit/contracts';
import { maskPhone, NotificationPlanner, smsOptedOut } from '@guestit/backend';
import { sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { type AuditActor, AuditWriter } from '../audit/audit-writer';
import { ScopedRepository } from '../tenancy/scoped-repository';

interface Row {
  id: string;
  guest_id: string;
  direction: string;
  channel: string;
  body: string;
  address: string;
  occurred_at: Date;
  read_at: Date | null;
  sent_by_name: string | null;
  notification_status: string | null;
}

const toMessage = (row: Row): GuestMessage => ({
  id: row.id,
  direction: row.direction as GuestMessage['direction'],
  channel: row.channel as MessageChannel,
  body: row.body,
  occurredAt: new Date(row.occurred_at).toISOString(),
  readAt: row.read_at ? new Date(row.read_at).toISOString() : null,
  sentBy: row.sent_by_name,
  status: row.direction === 'in' ? 'received' : ((row.notification_status ?? 'queued') as GuestMessage['status']),
});

/**
 * Messages (FEAT-017, FEAT-014 item 7; register DR-145, DR-155): the guest
 * conversations of a location — the texts guests sent (stored by the
 * messaging webhook) and the replies staff wrote — and the reply itself,
 * which goes out over the guest's channel through the one notification
 * sender, queued in the same transaction. Every change is audited without
 * the text.
 */
@Injectable()
export class MessagesService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(NotificationPlanner) private readonly planner: NotificationPlanner,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    super(database);
  }

  list(scope: TenantContext): Promise<ConversationList> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const { rows } = await sql<Row & { name: string | null; unread: number; in_address: string | null }>`
        SELECT DISTINCT ON (m.guest_id) m.id, m.guest_id, m.direction, m.channel, m.body, m.address,
               m.occurred_at, m.read_at, u.name AS sent_by_name, n.status AS notification_status, g.name,
               (SELECT count(*)::int FROM guest_message x
                 WHERE x.location_id = m.location_id AND x.guest_id = m.guest_id
                   AND x.direction = 'in' AND x.read_at IS NULL) AS unread,
               (SELECT x.address FROM guest_message x
                 WHERE x.location_id = m.location_id AND x.guest_id = m.guest_id AND x.direction = 'in'
                 ORDER BY x.occurred_at DESC LIMIT 1) AS in_address
          FROM guest_message m
          JOIN guest g ON g.id = m.guest_id
          LEFT JOIN user_ u ON u.id = m.sent_by
          LEFT JOIN notification n ON n.location_id = m.location_id AND n.id = m.notification_id
         WHERE m.location_id = ${location}
         ORDER BY m.guest_id, m.occurred_at DESC, m.id DESC`.execute(trx);
      // FEAT-024 P12: an archived conversation stays out of the list until a message comes after the archive.
      const archived = new Map(
        (
          await trx
            .selectFrom('conversation_archive')
            .select(['guest_id', 'archived_at'])
            .where('location_id', '=', location)
            .execute()
        ).map((row) => [row.guest_id, new Date(row.archived_at).getTime()]),
      );
      const items: Conversation[] = rows
        .filter((row) => {
          const at = archived.get(row.guest_id);
          return at === undefined || new Date(row.occurred_at).getTime() > at;
        })
        .map((row) => ({
          guestId: row.guest_id,
          name: row.name ?? '',
          address: maskPhone(row.in_address ?? row.address),
          channel: row.channel as MessageChannel,
          last: toMessage(row),
          unread: row.unread,
        }))
        .sort((a, b) => b.last.occurredAt.localeCompare(a.last.occurredAt));
      return { items, unread: items.reduce((sum, c) => sum + c.unread, 0) };
    });
  }

  thread(scope: TenantContext, guestId: string): Promise<ConversationThread> {
    return this.inScope(scope, (trx) => this.load(trx, scope, guestId));
  }

  markRead(scope: TenantContext, guestId: string, actor: AuditActor): Promise<ConversationThread> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      await this.load(trx, scope, guestId);
      const read = await trx
        .updateTable('guest_message')
        .set({ read_at: this.clock.now() })
        .where('location_id', '=', location)
        .where('guest_id', '=', guestId)
        .where('direction', '=', 'in')
        .where('read_at', 'is', null)
        .returning('id')
        .execute();
      if (read.length > 0) await this.record(trx, scope, actor, 'guest.messages_read', guestId, { count: read.length });
      return this.load(trx, scope, guestId);
    });
  }

  reply(scope: TenantContext, guestId: string, body: string, actor: AuditActor): Promise<ConversationThread> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const thread = await this.load(trx, scope, guestId);
      if (!thread.canReply) {
        throw ApiError.conflict(
          thread.replyBlocked === 'opted_out' ? 'GUEST_OPTED_OUT' : 'SMS_OFF',
          'A reply cannot be sent to this guest now.',
        );
      }
      const inbound = await trx
        .selectFrom('guest_message')
        .select(['address', 'channel'])
        .where('location_id', '=', location)
        .where('guest_id', '=', guestId)
        .where('direction', '=', 'in')
        .orderBy('occurred_at', 'desc')
        .executeTakeFirstOrThrow();
      const reservation = await trx
        .selectFrom('reservation')
        .select(['id', 'language'])
        .where('location_id', '=', location)
        .where('guest_id', '=', guestId)
        .orderBy('start_at', 'desc')
        .orderBy('id', 'desc')
        .executeTakeFirst();
      if (!reservation) throw ApiError.conflict('NO_RESERVATION', 'The guest has no reservation at this location.');
      const now = this.clock.now();
      const { notificationId } = await this.planner.reply(
        trx,
        { organisationId: scope.organisationId, locationId: location },
        { reservationId: reservation.id, language: reservation.language as Locale, phone: inbound.address },
        now,
      );
      const message = await trx
        .insertInto('guest_message')
        .values({
          organisation_id: scope.organisationId,
          location_id: location,
          guest_id: guestId,
          reservation_id: reservation.id,
          direction: 'out',
          channel: inbound.channel,
          body: body.trim(),
          address: inbound.address,
          notification_id: notificationId,
          sent_by: actor.actorId,
          occurred_at: now,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await this.record(trx, scope, actor, 'guest.message_sent', guestId, {
        channel: inbound.channel,
        messageId: message.id,
        notificationId,
      });
      return this.load(trx, scope, guestId);
    });
  }

  /**
   * FEAT-024 P12 (prototype `msgEditor` Archive; DR-161 aj): the conversation
   * leaves the list until the guest writes again; the messages stay. Archiving
   * again moves the moment forward. Audited without any text.
   */
  archive(scope: TenantContext, guestId: string, actor: AuditActor): Promise<void> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      await this.load(trx, scope, guestId);
      const now = this.clock.now();
      await trx
        .insertInto('conversation_archive')
        .values({
          organisation_id: scope.organisationId,
          location_id: location,
          guest_id: guestId,
          archived_at: now,
          archived_by: actor.actorId,
        })
        .onConflict((oc) =>
          oc.columns(['location_id', 'guest_id']).doUpdateSet({ archived_at: now, archived_by: actor.actorId }),
        )
        .execute();
      await this.record(trx, scope, actor, 'guest.conversation_archived', guestId, { archived: true });
    });
  }

  // --------------------------------------------------------------- helpers

  private async load(trx: Transaction<DB>, scope: TenantContext, guestId: string): Promise<ConversationThread> {
    const location = locationOf(scope);
    const { rows } = await sql<Row & { reservation_id: string | null }>`
      SELECT m.id, m.guest_id, m.direction, m.channel, m.body, m.address, m.occurred_at, m.read_at,
             m.reservation_id, u.name AS sent_by_name, n.status AS notification_status
        FROM guest_message m
        LEFT JOIN user_ u ON u.id = m.sent_by
        LEFT JOIN notification n ON n.location_id = m.location_id AND n.id = m.notification_id
       WHERE m.location_id = ${location} AND m.guest_id = ${guestId}
       ORDER BY m.occurred_at, m.id`.execute(trx);
    if (rows.length === 0) throw ApiError.notFound();
    const guest = await trx
      .selectFrom('guest')
      .select(['name', 'tags'])
      .where('organisation_id', '=', scope.organisationId)
      .where('id', '=', guestId)
      .executeTakeFirstOrThrow();
    const inbound = [...rows].reverse().find((row) => row.direction === 'in') ?? rows[rows.length - 1]!;
    const settings = await trx
      .selectFrom('location')
      .select('sms_enabled')
      .where('id', '=', location)
      .executeTakeFirstOrThrow();
    const optedOut = await smsOptedOut(trx, scope.organisationId, inbound.address, guestId);
    const replyBlocked = !settings.sms_enabled ? 'sms_off' : optedOut ? 'opted_out' : null;
    // FEAT-024 P12: the guest at this location and the reservation the conversation is about.
    const data = await trx
      .selectFrom('guest_location_data')
      .select('visits')
      .where('organisation_id', '=', scope.organisationId)
      .where('location_id', '=', location)
      .where('guest_id', '=', guestId)
      .executeTakeFirst();
    const { rows: last } = await sql<{ last: string | null }>`
      SELECT to_char(max(business_date), 'YYYY-MM-DD') AS last FROM reservation
       WHERE location_id = ${location} AND guest_id = ${guestId} AND visit_status = 'done'`.execute(trx);
    const named = [...rows].reverse().find((row) => row.reservation_id)?.reservation_id ?? null;
    const { rows: picked } = await sql<{ id: string; date: string }>`
      SELECT id, to_char(business_date, 'YYYY-MM-DD') AS date FROM reservation
       WHERE location_id = ${location} AND guest_id = ${guestId}
       ORDER BY (id = ${named}::uuid) DESC NULLS LAST,
                (start_at >= ${this.clock.now()}) DESC,
                CASE WHEN start_at >= ${this.clock.now()} THEN start_at END ASC,
                start_at DESC, id DESC
       LIMIT 1`.execute(trx);
    return {
      guestId,
      name: guest.name ?? '',
      address: maskPhone(inbound.address),
      channel: inbound.channel as MessageChannel,
      canReply: replyBlocked === null,
      replyBlocked,
      messages: rows.map(toMessage),
      profile: { visits: data?.visits ?? 0, lastVisit: last[0]?.last ?? null, tags: guest.tags ?? [] },
      reservation: picked[0] ?? null,
    };
  }

  private record(
    trx: Transaction<DB>,
    scope: TenantContext,
    actor: AuditActor,
    action: string,
    guestId: string,
    after: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.tenant(
      trx,
      {
        organisationId: scope.organisationId,
        locationId: locationOf(scope),
        ...actor,
        action,
        entityType: 'guest',
        entityId: guestId,
        after,
      },
      this.clock.now(),
    );
  }
}

function locationOf(scope: TenantContext): string {
  if (!scope.locationId) throw new Error('route without :locationId');
  return scope.locationId;
}
