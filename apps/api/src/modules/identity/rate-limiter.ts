import { Injectable } from '@nestjs/common';
import { type Kysely, sql, type Transaction } from 'kysely';
import type { DB } from '../../database/db.generated';

export type AttemptKind =
  | 'login'
  | 'password_forgot'
  | 'password_reset'
  | 'step_up'
  | 'pin_switch'
  | 'invitation_accept'
  | 'email_code_request'
  | 'email_code_verify';

export interface Attempt {
  kind: AttemptKind;
  ip?: string | null;
  userId?: string | null;
  trustedDeviceId?: string | null;
  succeeded: boolean;
}

/**
 * Rate-limiter evidence in PostgreSQL (docs/security/AUTHENTICATION.md §
 * Rules): every API instance sees the same counts, so the limits hold behind a
 * load balancer. Counts are over a sliding window of auth_attempt rows.
 */
@Injectable()
export class RateLimiter {
  async record(trx: Transaction<DB> | Kysely<DB>, attempt: Attempt, at: Date): Promise<void> {
    await trx
      .insertInto('auth_attempt')
      .values({
        kind: attempt.kind,
        ip: attempt.ip ?? null,
        user_id: attempt.userId ?? null,
        trusted_device_id: attempt.trustedDeviceId ?? null,
        succeeded: attempt.succeeded,
        occurred_at: at,
      })
      .execute();
  }

  /** Attempts of a kind since an instant, filtered by one key; failures only unless stated. */
  async count(
    db: Transaction<DB> | Kysely<DB>,
    kind: AttemptKind,
    since: Date,
    key: { ip?: string | null; userId?: string; trustedDeviceId?: string } = {},
    options: { failuresOnly?: boolean } = { failuresOnly: true },
  ): Promise<number> {
    let query = db
      .selectFrom('auth_attempt')
      .select(sql<string>`count(*)`.as('n'))
      .where('kind', '=', kind)
      .where('occurred_at', '>', since);
    if (options.failuresOnly) query = query.where('succeeded', '=', false);
    if (key.ip !== undefined) query = key.ip === null ? query.where('ip', 'is', null) : query.where('ip', '=', key.ip);
    if (key.userId) query = query.where('user_id', '=', key.userId);
    if (key.trustedDeviceId) query = query.where('trusted_device_id', '=', key.trustedDeviceId);
    const row = await query.executeTakeFirstOrThrow();
    return Number(row.n);
  }
}
