import type { Client } from 'pg';

/**
 * History for the prediction tests (block B21b): visits on earlier dates of
 * one location, inserted directly (as an import would), each with a measured
 * stay, plus no-shows and cancellations. `dates` are business dates; the
 * arrival is `time` in Europe/Amsterdam.
 */
export async function insertHistory(
  owner: Client,
  scope: { organisationId: string; locationId: string },
  rows: {
    date: string;
    time: string;
    partySize: number;
    stayMinutes?: number;
    status?: 'done' | 'no_show' | 'cancelled';
  }[],
): Promise<void> {
  for (const row of rows) {
    const status = row.status ?? 'done';
    await owner.query(
      `WITH s AS (SELECT (($3::date + $4::time) AT TIME ZONE 'Europe/Amsterdam') AS start_at)
       INSERT INTO reservation (organisation_id, location_id, start_at, business_date, time_zone, duration_min,
                                party_size, zone_id, booking_status, visit_status, channel, source,
                                arrived_at, seated_at, left_at, cancelled_at, no_show_at)
       SELECT $1, $2, s.start_at, $3::date, 'Europe/Amsterdam', 90, $5,
              (SELECT id FROM zone WHERE location_id = $2 ORDER BY sort_order, id LIMIT 1),
              CASE $6 WHEN 'done' THEN 'confirmed' ELSE $6 END,
              CASE $6 WHEN 'done' THEN 'done' ELSE 'expected' END,
              'counter', 'phone',
              CASE WHEN $6 = 'done' THEN s.start_at END,
              CASE WHEN $6 = 'done' THEN s.start_at END,
              CASE WHEN $6 = 'done' THEN s.start_at + make_interval(mins => $7) END,
              CASE WHEN $6 = 'cancelled' THEN s.start_at - interval '1 day' END,
              CASE WHEN $6 = 'no_show' THEN s.start_at + interval '30 minutes' END
         FROM s`,
      [scope.organisationId, scope.locationId, row.date, row.time, row.partySize, status, row.stayMinutes ?? 90],
    );
  }
}
