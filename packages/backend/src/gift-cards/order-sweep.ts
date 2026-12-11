import type { Logger } from '@guestit/observability/node';
import { sql } from 'kysely';
import type { Database } from '../database/database.ts';
import { withTenantContext } from '../database/tenant-context.ts';
import type { JobQueue } from '../jobs/queue.ts';

/**
 * The online shop's order sweep (FEAT-025 P2; ADR 0020, Proposed), every five
 * minutes. It finds the unfinished orders — `open`, or `paid` without a card —
 * older than two minutes (app_gift_card_orders_due: ids only, at most 500 per
 * run) and queues one `gift_card_order.settle` per order in that order's tenant
 * scope. The api settles it: it holds the payment provider and the one issue
 * path, asks the provider for the status, and issues the card at most once or
 * marks the order cancelled, expired or failed. An issued order is never
 * selected. Idempotent: the settle job is a singleton per order.
 */
export interface GiftCardOrderSweepResult {
  queued: number;
}

export async function giftCardOrderSweep(
  db: Database,
  queue: JobQueue | null,
  now: Date,
  logger: Logger,
): Promise<GiftCardOrderSweepResult> {
  if (!queue) return { queued: 0 };
  const { rows } = await sql<{ organisation_id: string; location_id: string; order_id: string }>`
    SELECT organisation_id, location_id, order_id FROM app_gift_card_orders_due(${now})`.execute(db);
  let queued = 0;
  for (const row of rows) {
    const scope = { organisationId: row.organisation_id, locationId: row.location_id };
    await withTenantContext(db, scope, async (trx) => {
      await queue.enqueue(trx, 'giftCardOrderSettle', {
        payload: { orderId: row.order_id },
        scope,
        singletonKey: row.order_id,
      });
    });
    queued += 1;
  }
  if (queued > 0) {
    logger.info('gift card order sweep', { operation: 'gift_card_order.sweep', outcome: 'queued', queued });
  }
  return { queued };
}
