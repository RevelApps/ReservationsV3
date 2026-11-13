import type { Logger } from '@guestit/observability/node';
import { sql } from 'kysely';
import type { Database } from '../database/database.ts';

/**
 * Releases holds past their expiry (block B12; T11; register DR-04). An
 * expired hold already stops counting at its expiry instant (the capacity
 * check filters on it); this job only records the release, so the work list
 * of live holds stays small. Platform scope, through a SECURITY DEFINER
 * function that touches ids and timestamps only. Idempotent.
 */
export async function releaseExpiredHolds(db: Database, now: Date, logger: Logger): Promise<{ released: number }> {
  const { rows } = await sql<{
    released: number;
  }>`SELECT app_release_expired_holds(${now}::timestamptz) AS released`.execute(db);
  const released = rows[0]?.released ?? 0;
  if (released > 0) {
    logger.info('holds released', { operation: 'capacity.hold_expiry', outcome: 'released', released });
  }
  return { released };
}
