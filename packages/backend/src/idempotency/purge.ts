import type { Logger } from '@guestit/observability/node';
import { sql } from 'kysely';
import type { Database } from '../database/database.ts';

/**
 * Expired stored answers of the idempotency layer (block B15). They hold
 * personal data (a reservation's contact) and are never replayed after 24
 * hours. Deleting is switched on with IDEMPOTENCY_PURGE=on; without it the job
 * only reports how many are due, like the guest retention (DR-09).
 */
export interface IdempotencyPurgeConfig {
  delete: boolean;
}

export function idempotencyPurgeFromEnv(env: Record<string, string | undefined>): IdempotencyPurgeConfig {
  return { delete: env.IDEMPOTENCY_PURGE === 'on' };
}

export async function purgeIdempotency(
  db: Database,
  config: IdempotencyPurgeConfig,
  now: Date,
  logger: Logger,
): Promise<{ due: number; deleted: number }> {
  const { rows } = await sql<{ n: number }>`
    SELECT app_purge_idempotency(${now}::timestamptz, ${config.delete}) AS n`.execute(db);
  const n = rows[0]?.n ?? 0;
  logger.info('idempotency records past expiry', {
    operation: 'idempotency.purge',
    outcome: config.delete ? 'deleted' : 'reported',
    count: n,
  });
  return config.delete ? { due: n, deleted: n } : { due: n, deleted: 0 };
}
