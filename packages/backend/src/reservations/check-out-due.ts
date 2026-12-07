import { currentCorrelationId } from '@guestit/observability/node';
import { sql } from 'kysely';
import type { AutoCheckoutLocation, CheckOutDue } from '../services/auto-checkout.ts';
import type { Database } from '../database/database.ts';
import { syncDecisionOutcome } from '../decisions/outcome.ts';
import { withTenantContext } from '../database/tenant-context.ts';
import { NotificationPlanner } from '../notifications/intents.ts';

/**
 * Checks out the due seated reservations of one location (block B13; RES-007;
 * register DR-54): visit status `done`, left at the planned end, one audit
 * event each. Runs in the location's tenant scope, so row-level security
 * applies as for any staff action. The planned end is a UTC instant: a stay
 * across midnight or a clock change needs no calendar logic (ADR 0016).
 *
 * Leaving at the planned end does not change the table occupancy, which
 * already ends there plus turn time, so the job never touches a table. It is
 * idempotent: a checked-out reservation is no longer seated, and rows another
 * transaction holds are skipped and found on the next run. The departure is
 * written into the decision log as well (block B20).
 */
export const checkOutDueReservations: CheckOutDue = async (
  db: Database,
  location: AutoCheckoutLocation,
  cutoff: Date,
  now: Date,
) =>
  withTenantContext(db, { organisationId: location.organisationId, locationId: location.locationId }, async (trx) => {
    const { rows } = await sql<{ id: string; left_at: Date }>`
      UPDATE reservation r
         SET visit_status = 'done',
             left_at = r.start_at + make_interval(mins => r.duration_min),
             version = r.version + 1
       WHERE r.id IN (
               SELECT id FROM reservation
                WHERE location_id = ${location.locationId}
                  AND booking_status = 'confirmed'
                  AND visit_status = 'seated'
                  AND start_at + make_interval(mins => duration_min) <= ${cutoff}::timestamptz
                FOR UPDATE SKIP LOCKED)
      RETURNING r.id, r.left_at`.execute(trx);
    if (rows.length === 0) return 0;
    // The departure in the decision log (block B20; DR-86 d), in the same transaction.
    await syncDecisionOutcome(
      trx,
      location.locationId,
      rows.map((row) => row.id),
    );
    await trx
      .insertInto('audit_event')
      .values(
        rows.map((row) => ({
          organisation_id: location.organisationId,
          location_id: location.locationId,
          actor_type: 'system',
          actor_id: null,
          occurred_at: now,
          action: 'reservation.auto_checkout',
          entity_type: 'reservation',
          entity_id: row.id,
          before_json: JSON.stringify({ visitStatus: 'seated' }),
          after_json: JSON.stringify({ visitStatus: 'done', leftAt: new Date(row.left_at).toISOString() }),
          reason: null,
          correlation_id: currentCorrelationId() ?? null,
        })),
      )
      .execute();
    // FEAT-019 item 7: the review request after the visit, when the location asks for one. It is
    // always due later, so it waits as a row for the dispatch sweep and needs no queue here.
    const planner = new NotificationPlanner(null);
    const scope = { organisationId: location.organisationId, locationId: location.locationId };
    for (const row of rows) await planner.plan(trx, scope, { kind: 'visited', reservationId: row.id }, now);
    return rows.length;
  });
