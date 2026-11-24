import { Inject, Injectable } from '@nestjs/common';
import type { SessionInfo, SessionSummary } from '@guestit/contracts';
import type { Selectable, Transaction } from 'kysely';
import { Clock } from '../../common/clock';
import type { Database } from '../../database/database';
import { DATABASE } from '../../database/database.module';
import type { DB, Session } from '../../database/db.generated';
import type { SessionPrincipal } from '../tenancy/access';
import { AUTH_LIMITS } from './auth-limits';
import type { ClientMeta } from './cookies';
import { requireDatabase } from './database-access';
import { newToken, sha256 } from './secrets';

type SessionRow = Selectable<Session>;
export type RevokeReason =
  | 'logout'
  | 'rotated'
  | 'revoked'
  | 'password_changed'
  | 'password_reset'
  | 'pin_switch'
  | 'device_untrusted'
  | 'membership_revoked';

export interface OpenSession {
  userId: string;
  authMethod: 'password' | 'pin' | 'email';
  persistent?: boolean;
  trustedDeviceId?: string | null;
  activeOrganisationId?: string | null;
  activeLocationId?: string | null;
  stepUpAt?: Date | null;
  rotatedFrom?: string | null;
  /** Rotation keeps the original lifetime: rotating never extends the 30-day limit. */
  createdAt?: Date;
  absoluteExpiresAt?: Date;
}

/** What the client receives once: the cookie value and the CSRF token. Only their hashes are stored. */
export interface IssuedSession {
  token: string;
  csrfToken: string;
  row: SessionRow;
}

/**
 * Server-side sessions (docs/security/AUTHENTICATION.md § Sessions; decision
 * B2): opaque 256-bit identifiers stored as hashes, 7 days idle and 30 days
 * absolute, rotation on sign-in, PIN switch and step-up, and central
 * revocation. Every instant comes from the injected clock.
 */
@Injectable()
export class SessionService {
  constructor(
    @Inject(DATABASE) private readonly database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  async open(trx: Transaction<DB>, spec: OpenSession, meta: ClientMeta, now: Date): Promise<IssuedSession> {
    const token = newToken();
    const csrfToken = newToken();
    const createdAt = spec.createdAt ?? now;
    const persistent = spec.persistent ?? spec.authMethod !== 'email';
    const lifetime =
      spec.authMethod === 'email' ? (persistent ? 7 * 86_400_000 : 12 * 3_600_000) : AUTH_LIMITS.sessionAbsoluteMs;
    const absolute = spec.absoluteExpiresAt ?? new Date(createdAt.getTime() + lifetime);
    const idle = new Date(Math.min(now.getTime() + AUTH_LIMITS.sessionIdleMs, absolute.getTime()));
    const row = await trx
      .insertInto('session')
      .values({
        token_hash: sha256(token),
        csrf_token_hash: sha256(csrfToken),
        user_id: spec.userId,
        auth_method: spec.authMethod,
        persistent,
        trusted_device_id: spec.trustedDeviceId ?? null,
        active_organisation_id: spec.activeOrganisationId ?? null,
        active_location_id: spec.activeLocationId ?? null,
        step_up_at: spec.stepUpAt ?? null,
        rotated_from: spec.rotatedFrom ?? null,
        created_at: createdAt,
        last_seen_at: now,
        idle_expires_at: idle,
        absolute_expires_at: absolute,
        ip: meta.ip,
        user_agent: meta.userAgent,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    return { token, csrfToken, row };
  }

  /**
   * The session for a cookie value, or null when it is unknown, revoked,
   * expired or its user is disabled. A valid use extends the idle expiry (at
   * most to the absolute expiry), written at most once a minute.
   */
  async authenticate(token: string | undefined): Promise<SessionPrincipal | null> {
    if (!token || token.length > 200) return null;
    const db = requireDatabase(this.database);
    const now = this.clock.now();
    const row = await db
      .selectFrom('session')
      .innerJoin('user_', 'user_.id', 'session.user_id')
      .selectAll('session')
      .where('session.token_hash', '=', sha256(token))
      .where('session.revoked_at', 'is', null)
      .where('user_.status', '=', 'active')
      .executeTakeFirst();
    if (!row || !isLive(row, now)) return null;
    if (now.getTime() - row.last_seen_at.getTime() >= AUTH_LIMITS.touchIntervalMs) {
      const idle = new Date(Math.min(now.getTime() + AUTH_LIMITS.sessionIdleMs, row.absolute_expires_at.getTime()));
      await db
        .updateTable('session')
        .set({ last_seen_at: now, idle_expires_at: idle })
        .where('id', '=', row.id)
        .where('revoked_at', 'is', null)
        .execute();
      row.last_seen_at = now;
      row.idle_expires_at = idle;
    }
    return toPrincipal(row);
  }

  /** A new identifier and CSRF token for the same sign-in; the old ones stop working. */
  async rotate(
    trx: Transaction<DB>,
    sessionId: string,
    changes: { stepUpAt?: Date },
    meta: ClientMeta,
    now: Date,
  ): Promise<IssuedSession | null> {
    const old = await trx
      .updateTable('session')
      .set({ revoked_at: now, revoked_reason: 'rotated' })
      .where('id', '=', sessionId)
      .where('revoked_at', 'is', null)
      .returningAll()
      .executeTakeFirst();
    // The row now carries the rotation's revoked_at; judge the expiry only.
    if (!old || !(now < old.idle_expires_at && now < old.absolute_expires_at)) return null;
    return this.open(
      trx,
      {
        userId: old.user_id,
        authMethod: old.auth_method as 'password' | 'pin' | 'email',
        persistent: old.persistent,
        trustedDeviceId: old.trusted_device_id,
        activeOrganisationId: old.active_organisation_id,
        activeLocationId: old.active_location_id,
        stepUpAt: changes.stepUpAt ?? old.step_up_at,
        rotatedFrom: old.id,
        createdAt: old.created_at,
        absoluteExpiresAt: old.absolute_expires_at,
      },
      meta,
      now,
    );
  }

  async revoke(
    trx: Transaction<DB>,
    sessionId: string,
    userId: string,
    reason: RevokeReason,
    now: Date,
  ): Promise<boolean> {
    const result = await trx
      .updateTable('session')
      .set({ revoked_at: now, revoked_reason: reason })
      .where('id', '=', sessionId)
      .where('user_id', '=', userId)
      .where('revoked_at', 'is', null)
      .executeTakeFirst();
    return result.numUpdatedRows > 0n;
  }

  /** Central revocation: every session of the user (optionally except one). */
  async revokeAllForUser(
    trx: Transaction<DB>,
    userId: string,
    reason: RevokeReason,
    now: Date,
    exceptSessionId?: string,
  ): Promise<number> {
    let query = trx
      .updateTable('session')
      .set({ revoked_at: now, revoked_reason: reason })
      .where('user_id', '=', userId)
      .where('revoked_at', 'is', null);
    if (exceptSessionId) query = query.where('id', '<>', exceptSessionId);
    const result = await query.executeTakeFirst();
    return Number(result.numUpdatedRows);
  }

  /**
   * A revoked membership (block B06): the user's sessions bound to that
   * organisation end. Other sessions lose the organisation at once anyway,
   * because permissions are read on every request.
   */
  async revokeForOrganisation(
    trx: Transaction<DB>,
    userId: string,
    organisationId: string,
    reason: RevokeReason,
    now: Date,
  ): Promise<number> {
    const result = await trx
      .updateTable('session')
      .set({ revoked_at: now, revoked_reason: reason })
      .where('user_id', '=', userId)
      .where('active_organisation_id', '=', organisationId)
      .where('revoked_at', 'is', null)
      .executeTakeFirst();
    return Number(result.numUpdatedRows);
  }

  async revokeAllForDevice(trx: Transaction<DB>, deviceId: string, reason: RevokeReason, now: Date): Promise<number> {
    const result = await trx
      .updateTable('session')
      .set({ revoked_at: now, revoked_reason: reason })
      .where('trusted_device_id', '=', deviceId)
      .where('revoked_at', 'is', null)
      .executeTakeFirst();
    return Number(result.numUpdatedRows);
  }

  async list(userId: string, currentSessionId: string): Promise<SessionSummary[]> {
    const now = this.clock.now();
    const rows = await requireDatabase(this.database)
      .selectFrom('session')
      .selectAll()
      .where('user_id', '=', userId)
      .where('revoked_at', 'is', null)
      .where('idle_expires_at', '>', now)
      .where('absolute_expires_at', '>', now)
      .orderBy('last_seen_at', 'desc')
      .execute();
    return rows.map((row) => ({
      id: row.id,
      authMethod: row.auth_method as 'password' | 'pin' | 'email',
      current: row.id === currentSessionId,
      trustedDeviceId: row.trusted_device_id,
      createdAt: row.created_at.toISOString(),
      lastSeenAt: row.last_seen_at.toISOString(),
      idleExpiresAt: row.idle_expires_at.toISOString(),
      absoluteExpiresAt: row.absolute_expires_at.toISOString(),
      ip: row.ip,
      userAgent: row.user_agent,
    }));
  }
}

function isLive(row: SessionRow, now: Date): boolean {
  return row.revoked_at === null && now < row.idle_expires_at && now < row.absolute_expires_at;
}

export function toPrincipal(row: SessionRow): SessionPrincipal {
  return {
    id: row.id,
    userId: row.user_id,
    authMethod: row.auth_method as 'password' | 'pin' | 'email',
    activeOrganisationId: row.active_organisation_id,
    activeLocationId: row.active_location_id,
    trustedDeviceId: row.trusted_device_id,
    stepUpAt: row.step_up_at,
    csrfTokenHash: row.csrf_token_hash,
    idleExpiresAt: row.idle_expires_at,
    absoluteExpiresAt: row.absolute_expires_at,
  };
}

/** The contract view; stepUpUntil is null once the 10 minutes have passed. */
export function sessionInfo(session: SessionPrincipal, now: Date): SessionInfo {
  const stepUpUntil = session.stepUpAt ? new Date(session.stepUpAt.getTime() + AUTH_LIMITS.stepUpMs) : null;
  return {
    id: session.id,
    authMethod: session.authMethod,
    activeOrganisationId: session.activeOrganisationId,
    activeLocationId: session.activeLocationId,
    trustedDeviceId: session.trustedDeviceId,
    stepUpUntil: stepUpUntil && stepUpUntil > now ? stepUpUntil.toISOString() : null,
    idleExpiresAt: session.idleExpiresAt.toISOString(),
    absoluteExpiresAt: session.absoluteExpiresAt.toISOString(),
  };
}
