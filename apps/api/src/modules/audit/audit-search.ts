import { Inject, Injectable } from '@nestjs/common';
import {
  AUDIT_PAGE_DEFAULT,
  AUDIT_WINDOW_DEFAULT_DAYS,
  AUDIT_WINDOW_MAX_DAYS,
  type AuditEvent,
  type AuditPage,
  type AuditQuery,
} from '@guestit/contracts';
import type { Selectable } from 'kysely';
import { z } from 'zod';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { AuditEvent as AuditEventRow } from '../../database/db.generated';
import { withTenantContext } from '../../database/tenant-context';
import type { Reach } from '../tenancy/access';

const DAY = 86_400_000;

const Cursor = z.strictObject({ t: z.iso.datetime({ offset: true }), id: z.uuid() });

/**
 * Audit search (block B07; AUDIT-002). Runs in the organisation's tenant
 * context (row-level security) and narrows to the caller's reach: with
 * organisation-wide audit.read every event; with audit.read at some
 * locations only the events of those locations — organisation-level events
 * (no location) stay hidden (product owner 2026-11-13, register DR-48).
 * Newest first, keyset pagination on (occurred_at, id).
 */
@Injectable()
export class AuditSearch {
  constructor(
    @Inject(DATABASE) private readonly database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  async search(organisationId: string, reach: Reach, query: AuditQuery): Promise<AuditPage> {
    if (!this.database) throw new Error('DATABASE_URL is not configured');
    const to = query.to ? new Date(query.to) : this.clock.now();
    const from = query.from ? new Date(query.from) : new Date(to.getTime() - AUDIT_WINDOW_DEFAULT_DAYS * DAY);
    if (from.getTime() > to.getTime()) throw ApiError.validation([{ field: 'from', code: 'after_to' }]);
    if (to.getTime() - from.getTime() > AUDIT_WINDOW_MAX_DAYS * DAY) {
      throw ApiError.validation([{ field: 'from', code: 'window_too_long' }]);
    }
    if (query.locationId && reach !== 'all' && !reach.includes(query.locationId)) throw ApiError.notFound();
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;
    const limit = query.limit ?? AUDIT_PAGE_DEFAULT;

    const rows = await withTenantContext(this.database, { organisationId }, (trx) => {
      let select = trx
        .selectFrom('audit_event')
        .selectAll()
        .where('organisation_id', '=', organisationId)
        .where('occurred_at', '>=', from)
        .where('occurred_at', '<=', to);
      if (reach !== 'all') {
        if (reach.length === 0) return Promise.resolve([] as Selectable<AuditEventRow>[]);
        select = select.where('location_id', 'in', [...reach]);
      }
      if (query.locationId) select = select.where('location_id', '=', query.locationId);
      if (query.entity) select = select.where('entity_id', '=', query.entity);
      if (query.actor) select = select.where('actor_id', '=', query.actor);
      if (cursor) {
        select = select.where((eb) =>
          eb.or([
            eb('occurred_at', '<', cursor.at),
            eb.and([eb('occurred_at', '=', cursor.at), eb('id', '<', cursor.id)]),
          ]),
        );
      }
      return select
        .orderBy('occurred_at', 'desc')
        .orderBy('id', 'desc')
        .limit(limit + 1)
        .execute();
    });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      items: page.map(toContract),
      nextCursor: rows.length > limit && last ? encodeCursor(new Date(last.occurred_at), last.id) : null,
    };
  }
}

export function encodeCursor(at: Date, id: string): string {
  return Buffer.from(JSON.stringify({ t: at.toISOString(), id }), 'utf8').toString('base64url');
}

export function decodeCursor(value: string): { at: Date; id: string } {
  try {
    const parsed = Cursor.parse(JSON.parse(Buffer.from(value, 'base64url').toString('utf8')));
    return { at: new Date(parsed.t), id: parsed.id };
  } catch {
    throw ApiError.validation([{ field: 'cursor', code: 'invalid_cursor' }]);
  }
}

const json = (value: unknown): Record<string, unknown> | null =>
  value === null || value === undefined
    ? null
    : ((typeof value === 'string' ? JSON.parse(value) : value) as Record<string, unknown>);

function toContract(row: Selectable<AuditEventRow>): AuditEvent {
  return {
    id: row.id,
    occurredAt: new Date(row.occurred_at).toISOString(),
    action: row.action,
    actorType: row.actor_type as AuditEvent['actorType'],
    actorId: row.actor_id,
    actorScope: (row.actor_scope ?? null) as AuditEvent['actorScope'],
    locationId: row.location_id,
    entityType: row.entity_type,
    entityId: row.entity_id,
    before: json(row.before_json),
    after: json(row.after_json),
    reason: row.reason,
    correlationId: row.correlation_id,
  };
}
