import type { GoogleCheckProblem, GoogleState } from '@guestit/contracts';
import { sql, type Transaction } from 'kysely';
import type { DB } from '../../../database/db.generated';

/**
 * Reads shared by the Google page and the public booking path (block B33;
 * FEAT-009 P2–P4; ADR 0011). Called inside the caller's scoped transaction,
 * so row-level security applies as well as the explicit location filter.
 */

/** The owner's choice; no row means active (nothing recorded yet). */
export async function googleState(trx: Transaction<DB>, locationId: string): Promise<GoogleState> {
  const row = await trx
    .selectFrom('google_integration')
    .select('state')
    .where('location_id', '=', locationId)
    .executeTakeFirst();
  return (row?.state as GoogleState | undefined) ?? 'active';
}

/**
 * The link check (DR-97 a): the facts that decide whether a visitor through
 * the link can book. No outgoing call. The public slug is NOT NULL and unique
 * (ADR 0012), so it is never missing.
 */
export async function googleProblems(
  trx: Transaction<DB>,
  organisationId: string,
  locationId: string,
): Promise<GoogleCheckProblem[]> {
  const { rows } = await sql<{ tables: boolean; services: boolean; closed: boolean }>`
    SELECT EXISTS (
             SELECT 1 FROM floor_table t JOIN zone z ON z.id = t.zone_id AND z.location_id = t.location_id
              WHERE t.location_id = ${locationId}::uuid AND t.archived_at IS NULL AND NOT t.excluded
                AND t.online_bookable AND z.archived_at IS NULL AND z.online_bookable) AS tables,
           EXISTS (
             SELECT 1 FROM service s
              WHERE s.location_id = ${locationId}::uuid AND s.active AND s.archived_at IS NULL) AS services,
           app_trial_read_only(${organisationId}::uuid) AS closed`.execute(trx);
  const facts = rows[0];
  const problems: GoogleCheckProblem[] = [];
  if (!facts?.tables) problems.push('no_online_table');
  if (!facts?.services) problems.push('no_service');
  if (facts?.closed) problems.push('booking_closed');
  return problems;
}

/**
 * Evidence for *Verbonden* (P3): guest bookings that came through the
 * Google-tagged link — online, `source = google` and the detail the public
 * path writes (`link`, or `google` from block B37; DR-96). Staff writes cannot
 * set these details, so a staff-marked booking never counts. `thisMonth`:
 * live bookings whose business date falls in the location's current month.
 */
export async function googleEvidence(
  trx: Transaction<DB>,
  locationId: string,
  today: string,
): Promise<{ firstAt: string | null; lastAt: string | null; thisMonth: number }> {
  const { rows } = await sql<{ first_at: Date | null; last_at: Date | null; this_month: number }>`
    SELECT min(created_at) AS first_at, max(created_at) AS last_at,
           count(*) FILTER (
             WHERE booking_status <> 'cancelled'
               AND date_trunc('month', business_date) = date_trunc('month', ${today}::date))::int AS this_month
      FROM reservation
     WHERE location_id = ${locationId}::uuid AND source = 'google' AND channel = 'online'
       AND source_detail IN ('link', 'google')`.execute(trx);
  const row = rows[0];
  return {
    firstAt: row?.first_at ? new Date(row.first_at).toISOString() : null,
    lastAt: row?.last_at ? new Date(row.last_at).toISOString() : null,
    thisMonth: row?.this_month ?? 0,
  };
}
