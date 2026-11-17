import { Inject, Injectable } from '@nestjs/common';
import type { CreatePosConnectionRequest, PosConnection } from '@guestit/contracts';
import { sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { AuditWriter } from '../audit/audit-writer';
import { ScopedRepository } from '../tenancy/scoped-repository';

export interface PosConnectionRow {
  id: string;
  organisation_id: string;
  location_id: string;
  provider: string;
  mode: string;
  status: string;
  version: number;
  created_at: Date | string;
  removed_at: Date | string | null;
  last_event_at: Date | string | null;
}

/**
 * A location's POS connection records (block B27b; ADM-003; decision T9;
 * register DR-79 c, DR-03). A record holds the provider's name, who set it up
 * (the restaurant itself, or a Guestit Admin through a platform role) and its
 * status — no credentials and no provider call: the status stays `pending`
 * until block B35 verifies a provider. Removing keeps the row. Every change is
 * audited; the routes require integration.manage and step-up.
 */
@Injectable()
export class PosConnectionsService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    super(database);
  }

  list(scope: TenantContext): Promise<PosConnection[]> {
    return this.inScope(scope, async (trx) => {
      await this.checkLocation(trx, scope);
      const rows = await trx
        .selectFrom('pos_connection')
        .selectAll()
        .where(this.organisationFilter('pos_connection', scope))
        .where('location_id', '=', locationOf(scope))
        .orderBy('created_at', 'desc')
        .orderBy('id')
        .execute();
      return rows.map(posConnectionOf);
    });
  }

  create(scope: TenantContext, userId: string, body: CreatePosConnectionRequest): Promise<PosConnection> {
    const location = locationOf(scope);
    const now = this.clock.now();
    return this.inScope(scope, async (trx) => {
      await this.checkLocation(trx, scope);
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`pos_connection:${location}`}))`.execute(trx);
      const open = await trx
        .selectFrom('pos_connection')
        .select('id')
        .where('location_id', '=', location)
        .where('status', '<>', 'removed')
        .where(sql<boolean>`lower(btrim(provider)) = lower(btrim(${body.provider}))`)
        .executeTakeFirst();
      if (open) {
        throw ApiError.conflict('POS_CONNECTION_EXISTS', 'This location already has a connection with this provider.');
      }
      // A Guestit role sets it up for the restaurant (decision T9); anyone else is the restaurant itself.
      const { rows } = await sql<{ scope: string | null }>`
        SELECT app_actor_scope(${userId}::uuid, ${scope.organisationId}::uuid, ${location}::uuid, ${now}) AS scope
      `.execute(trx);
      const mode = rows[0]?.scope === 'platform' ? 'admin_managed' : 'self_service';
      const row = await trx
        .insertInto('pos_connection')
        .values({
          organisation_id: scope.organisationId,
          location_id: location,
          provider: body.provider,
          mode,
          created_by: userId,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      const created = posConnectionOf(row);
      await this.write(trx, scope, userId, 'integration.pos_connection_created', created.id, undefined, {
        provider: created.provider,
        mode: created.mode,
        status: created.status,
      });
      return created;
    });
  }

  remove(scope: TenantContext, userId: string, id: string): Promise<PosConnection> {
    const location = locationOf(scope);
    const now = this.clock.now();
    return this.inScope(scope, async (trx) => {
      await this.checkLocation(trx, scope);
      const found = await trx
        .selectFrom('pos_connection')
        .selectAll()
        .where(this.organisationFilter('pos_connection', scope))
        .where('location_id', '=', location)
        .where('id', '=', id)
        .forUpdate()
        .executeTakeFirst();
      if (!found) throw ApiError.notFound();
      if (found.status === 'removed') {
        throw ApiError.conflict('POS_CONNECTION_REMOVED', 'This connection has already been removed.');
      }
      const row = await trx
        .updateTable('pos_connection')
        .set((eb) => ({ status: 'removed', removed_at: now, removed_by: userId, version: eb('version', '+', 1) }))
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
      const removed = posConnectionOf(row);
      await this.write(
        trx,
        scope,
        userId,
        'integration.pos_connection_removed',
        id,
        { status: found.status },
        { status: removed.status },
      );
      return removed;
    });
  }

  /** The location must be in the caller's organisation (404 otherwise). */
  private async checkLocation(trx: Transaction<DB>, scope: TenantContext): Promise<void> {
    const row = await trx
      .selectFrom('location')
      .select('id')
      .where(this.organisationFilter('location', scope))
      .where('id', '=', locationOf(scope))
      .executeTakeFirst();
    if (!row) throw ApiError.notFound();
  }

  private async write(
    trx: Transaction<DB>,
    scope: TenantContext,
    userId: string,
    action: string,
    entityId: string,
    before: Record<string, unknown> | undefined,
    after: Record<string, unknown>,
  ): Promise<void> {
    await this.audit.tenant(
      trx,
      {
        organisationId: scope.organisationId,
        locationId: locationOf(scope),
        actorType: 'staff',
        actorId: userId,
        action,
        entityType: 'pos_connection',
        entityId,
        ...(before ? { before } : {}),
        after,
      },
      this.clock.now(),
    );
  }
}

function locationOf(scope: TenantContext): string {
  if (!scope.locationId) throw ApiError.notFound();
  return scope.locationId;
}

const iso = (value: Date | string) => new Date(value).toISOString();

export function posConnectionOf(row: PosConnectionRow): PosConnection {
  return {
    id: row.id,
    organisationId: row.organisation_id,
    locationId: row.location_id,
    provider: row.provider,
    mode: row.mode === 'admin_managed' ? 'admin_managed' : 'self_service',
    status: row.status === 'removed' ? 'removed' : 'pending',
    version: row.version,
    createdAt: iso(row.created_at),
    removedAt: row.removed_at ? iso(row.removed_at) : null,
    lastEventAt: row.last_event_at ? iso(row.last_event_at) : null,
  };
}
