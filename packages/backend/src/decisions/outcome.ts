import { sql, type Transaction } from 'kysely';
import type { DB } from '../database/db.generated.ts';

/**
 * The real outcome in the optimizer decision log (block B20; OPT-009;
 * register DR-86 d): arrival, seating, departure, the final status and the
 * table the guest actually had, written into every assignment decision of the
 * reservation in the same transaction as the status change.
 *
 * It copies the reservation's current state rather than applying a delta, so
 * it is idempotent and an undo (a restored no-show, a reopened visit) corrects
 * the log too. The actual table is the active assignment's seat once the guest
 * is seated; a later release (cancel, no-show) keeps the table that was had.
 * Only the outcome columns are written (the application may update nothing
 * else in the decision log).
 */
export async function syncDecisionOutcome(
  trx: Transaction<DB>,
  locationId: string,
  reservationIds: readonly string[],
): Promise<void> {
  if (reservationIds.length === 0) return;
  await sql`
    UPDATE optimizer_decision d
       SET actual_arrival_at = r.arrived_at,
           actual_seated_at = r.seated_at,
           actual_departed_at = r.left_at,
           final_status = CASE
             WHEN r.booking_status = 'cancelled' THEN 'cancelled'
             WHEN r.booking_status = 'no_show' THEN 'no_show'
             WHEN r.visit_status = 'done' THEN 'finished'
           END,
           actual_table_id = CASE WHEN r.seated_at IS NULL THEN NULL
                                  WHEN a.id IS NULL THEN d.actual_table_id ELSE a.table_id END,
           actual_combination_id = CASE WHEN r.seated_at IS NULL THEN NULL
                                        WHEN a.id IS NULL THEN d.actual_combination_id ELSE a.combination_id END
      FROM reservation r
      LEFT JOIN table_assignment a ON a.reservation_id = r.id AND a.active
     WHERE r.location_id = ${locationId}
       AND r.id = ANY(${sql.val([...reservationIds])}::uuid[])
       AND d.location_id = r.location_id
       AND d.reservation_id = r.id
       AND d.kind = 'assignment'`.execute(trx);
}
