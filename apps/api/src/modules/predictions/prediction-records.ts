import type { Transaction } from 'kysely';
import type { DB } from '../../database/db.generated';

/**
 * The latest recorded predictions of a reservation (block B21b), for the
 * decision log's `predicted_duration_min` and `prediction_ids` (block B20
 * fields, "predictions arrive with block B21"). Rows recorded together share
 * their `created_at`.
 */
export async function latestPredictions(
  trx: Transaction<DB>,
  locationId: string,
  reservationId: string,
): Promise<{ durationMinutes: number | null; ids: string[] }> {
  const rows = await trx
    .selectFrom('prediction')
    .select(['id', 'kind', 'value', 'created_at'])
    .where('location_id', '=', locationId)
    .where('subject_id', '=', reservationId)
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .limit(3)
    .execute();
  if (rows.length === 0) return { durationMinutes: null, ids: [] };
  const at = new Date(rows[0]!.created_at).getTime();
  const batch = rows.filter((row) => new Date(row.created_at).getTime() === at);
  const duration = batch.find((row) => row.kind === 'duration');
  return { durationMinutes: duration ? Math.round(Number(duration.value)) : null, ids: batch.map((row) => row.id) };
}
