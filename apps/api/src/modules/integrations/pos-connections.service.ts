import { Inject, Injectable } from '@nestjs/common';
import type { CreatePosConnectionRequest, IssuedPosSecret, PosConnection } from '@guestit/contracts';
import { sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { AuditWriter } from '../audit/audit-writer';
import { ScopedRepository } from '../tenancy/scoped-repository';
import {
  newPosSecret,
  POS_WALKINS,
  posAvailable,
  posUnavailable,
  type PosWalkInsSetup,
  sealSecret,
} from './pos/pos-walkins.config';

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
  secret_issued_at: Date | string | null;
}

/**
 * A location's POS connection records (block B27b; ADM-003; decision T9;
 * register DR-79 c, DR-03). A record holds the provider's name, who set it up
 * (the restaurant itself, or a Guestit Admin through a platform role) and its
 * status. Block B35 (DR-99 b): issuing a signing secret makes it `active`, so
 * the POS can post walk-in events; the secret is shown once and stored
 * encrypted. Removing keeps the row and drops the secret. Every change is
 * audited; the routes require integration.manage and step-up. No call to a
 * POS is ever made.
 */
@Injectable()
export class PosConnectionsService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(POS_WALKINS) private readonly setup: PosWalkInsSetup,
  ) {
    super(database);
  }

  /**
   * A new signing secret (block B35; DR-99 b), returned this once; issuing
   * again replaces it at once (rotation). Needs the import switched on.
   */
  issueSecret(scope: TenantContext, userId: string, id: string, version: number): Promise<IssuedPosSecret> {
    const setup = this.setup;
    if (!posAvailable(setup)) throw posUnavailable();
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
      if (found.version !== version) {
        throw ApiError.conflict('STALE_VERSION', 'Someone else changed this connection first.');
      }
      const secret = newPosSecret();
      const row = await trx
        .updateTable('pos_connection')
        .set((eb) => ({
          status: 'active',
          secret_ciphertext: sealSecret(setup.key, id, secret),
          secret_issued_at: now,
          secret_issued_by: userId,
          version: eb('version', '+', 1),
        }))
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
      const issued = posConnectionOf(row);
      await this.write(
        trx,
        scope,
        userId,
        found.secret_issued_at ? 'integration.pos_secret_rotated' : 'integration.pos_secret_issued',
        id,
        { status: found.status },
        { status: issued.status, secretIssuedAt: issued.secretIssuedAt },
      );
      return { connection: issued, secret, endpoint: `/api/integrations/pos/${id}/events` };
    });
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
        // Block B35: the secret goes with it, so the POS can no longer post events.
        .set((eb) => ({
          status: 'removed',
          removed_at: now,
          removed_by: userId,
          secret_ciphertext: null,
          secret_issued_at: null,
          secret_issued_by: null,
          version: eb('version', '+', 1),
        }))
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
    status: row.status === 'removed' ? 'removed' : row.status === 'active' ? 'active' : 'pending',
    version: row.version,
    createdAt: iso(row.created_at),
    removedAt: row.removed_at ? iso(row.removed_at) : null,
    lastEventAt: row.last_event_at ? iso(row.last_event_at) : null,
    secretIssuedAt: row.secret_issued_at ? iso(row.secret_issued_at) : null,
  };
}
