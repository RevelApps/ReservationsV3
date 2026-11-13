import { Injectable } from '@nestjs/common';
import { currentCorrelationId } from '@guestit/observability/node';
import type { Transaction } from 'kysely';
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

/** Who did it: a signed-in staff member, or the system (seed, onboarding by a channel, jobs). */
export interface AuditActor {
  actorType: 'staff' | 'system';
  actorId: string | null;
}

export const SYSTEM_ACTOR: AuditActor = { actorType: 'system', actorId: null };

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
  /** The transaction must already carry the event's tenant context (row-level security). */
  async tenant(trx: Transaction<DB>, event: TenantAuditEvent, at: Date): Promise<void> {
    await trx
      .insertInto('audit_event')
      .values({
        organisation_id: event.organisationId,
        location_id: event.locationId ?? null,
        actor_type: event.actorType,
        actor_id: event.actorId ?? null,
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
