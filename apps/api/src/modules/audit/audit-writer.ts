import { Injectable } from '@nestjs/common';
import { currentCorrelationId } from '@guestit/observability/node';
import { sql, type Transaction } from 'kysely';
import type { DB } from '../../database/db.generated';

/**
 * The minimal audit write interface (block B05; registers DR-31, DR-32).
 * Block B07 adds partitioning, search, immutability tests and retention behind
 * this same interface. Events are written in the transaction of the change
 * they describe. Never pass passwords, PINs, tokens or codes.
 */
export interface TenantAuditEvent {
  organisationId: string;
  locationId?: string | null;
  action: string;
  actorType: 'staff' | 'guest' | 'system' | 'import';
  actorId?: string | null;
  entityType?: string;
  entityId?: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  reason?: string;
}

/**
 * Who did it: a signed-in staff member, the system (seed, onboarding by a
 * channel, jobs), or a guest on the public booking or manage routes (block
 * B15; no id: the guest is not a user).
 */
export interface AuditActor {
  actorType: 'staff' | 'system' | 'guest';
  actorId: string | null;
}

export const SYSTEM_ACTOR: AuditActor = { actorType: 'system', actorId: null };
export const GUEST_ACTOR: AuditActor = { actorType: 'guest', actorId: null };

/** An event without an organisation: sign-in, password reset (DR-32). */
export interface PlatformAuditEvent {
  action: string;
  actorType: 'staff' | 'system' | 'anonymous';
  actorId?: string | null;
  entityType?: string;
  entityId?: string;
  after?: Record<string, unknown>;
  reason?: string;
  ip?: string | null;
}

@Injectable()
export class AuditWriter {
  /**
   * The transaction must already carry the event's tenant context (row-level
   * security). A staff actor's scope — at the location, through HQ or as
   * Guestit — is derived from their grants at the event's time (block B22c;
   * DR-75 b), so an HQ action is marked whichever service writes it.
   */
  async tenant(trx: Transaction<DB>, event: TenantAuditEvent, at: Date): Promise<void> {
    const locationId = event.locationId ?? null;
    const actorId = event.actorId ?? null;
    await trx
      .insertInto('audit_event')
      .values({
        organisation_id: event.organisationId,
        location_id: locationId,
        actor_type: event.actorType,
        actor_id: actorId,
        actor_scope:
          event.actorType === 'staff' && actorId
            ? sql<
                string | null
              >`app_actor_scope(${actorId}::uuid, ${event.organisationId}::uuid, ${locationId}::uuid, ${at})`
            : null,
        occurred_at: at,
        action: event.action,
        entity_type: event.entityType ?? null,
        entity_id: event.entityId ?? null,
        before_json: event.before ? JSON.stringify(event.before) : null,
        after_json: event.after ? JSON.stringify(event.after) : null,
        reason: event.reason ?? null,
        correlation_id: currentCorrelationId() ?? null,
      })
      .execute();
  }

  async platform(trx: Transaction<DB>, event: PlatformAuditEvent, at: Date): Promise<void> {
    await trx
      .insertInto('platform_audit_event')
      .values({
        actor_type: event.actorType,
        actor_id: event.actorId ?? null,
        occurred_at: at,
        action: event.action,
        entity_type: event.entityType ?? null,
        entity_id: event.entityId ?? null,
        after_json: event.after ? JSON.stringify(event.after) : null,
        reason: event.reason ?? null,
        ip: event.ip ?? null,
        correlation_id: currentCorrelationId() ?? null,
      })
      .execute();
  }
}
