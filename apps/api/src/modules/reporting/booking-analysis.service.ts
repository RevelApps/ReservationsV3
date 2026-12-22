import type { BookingAnalysis, BookingAnalysisQuery, WithheldReason } from '@guestit/contracts';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import { measuredLocations } from '../public-booking/booking-attempts.service';
import type { TenantContext } from '../../database/tenant-context';
import { ScopedRepository } from '../tenancy/scoped-repository';
import { analyse, type AttemptEvent, type ReservationNow } from './booking-analysis-rules';

/**
 * Booking analysis (FEAT-039 § 4; DR-199): read only. The steps of the attempts that started in the period
 * (local opening date), the reservations they made as they are now, and the location's own count of widget
 * bookings, to check the link against. Repeat a period with the same query and the same measureVersion.
 */
@Injectable()
export class BookingAnalysisService extends ScopedRepository {
  private readonly measures = (locationId: string) => measuredLocations(process.env)(locationId);

  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    super(database);
  }

  location(scope: TenantContext, query: BookingAnalysisQuery): Promise<BookingAnalysis> {
    const locationId = scope.locationId!;
    return this.inScope(scope, async (trx) => {
      const { timezone } = await trx
        .selectFrom('location')
        .select('timezone')
        .where('id', '=', locationId)
        .executeTakeFirstOrThrow();
      // Attempts that began on a local date in the period: a day either side covers every time zone.
      const events = await sql<{
        attempt_id: string;
        query_id: string | null;
        kind: AttemptEvent['kind'];
        occurred_at: Date;
        device: AttemptEvent['device'];
        service_date: string | null;
        party_size: number | null;
        preference: AttemptEvent['preference'];
        desired_time: string | null;
        offered_times: string[] | null;
        day_status: string | null;
        withheld: Partial<Record<WithheldReason, number>> | null;
        chosen_time: string | null;
        error_code: string | null;
        reservation_id: string | null;
        booking_status: AttemptEvent['bookingStatus'];
      }>`
        WITH started AS (
          SELECT attempt_id FROM booking_attempt_event
           WHERE location_id = ${locationId}::uuid
           GROUP BY attempt_id
          HAVING (min(occurred_at) AT TIME ZONE ${timezone})::date BETWEEN ${query.from}::date AND ${query.to}::date
        )
        SELECT e.attempt_id, e.query_id, e.kind, e.occurred_at, e.device, e.service_date::text AS service_date,
               e.party_size, e.preference, to_char(e.desired_time, 'HH24:MI') AS desired_time,
               ARRAY(SELECT to_char(t, 'HH24:MI') FROM unnest(e.offered_times) AS t) AS offered_times,
               e.day_status, e.withheld, to_char(e.chosen_time, 'HH24:MI') AS chosen_time, e.error_code,
               e.reservation_id, e.booking_status
          FROM booking_attempt_event e
          JOIN started s ON s.attempt_id = e.attempt_id
         WHERE e.location_id = ${locationId}::uuid
         ORDER BY e.occurred_at, e.event_id`.execute(trx);
      const linked = [
        ...new Set(events.rows.map((row) => row.reservation_id).filter((id): id is string => id !== null)),
      ];
      const reservations = new Map<string, ReservationNow>();
      if (linked.length) {
        const rows = await sql<{
          id: string;
          booking_status: ReservationNow['status'];
          local_date: string;
          local_time: string;
          party_size: number;
        }>`
          SELECT r.id, r.booking_status, to_char(r.start_at AT TIME ZONE r.time_zone, 'YYYY-MM-DD') AS local_date,
                 to_char(r.start_at AT TIME ZONE r.time_zone, 'HH24:MI') AS local_time, r.party_size
            FROM reservation r
           WHERE r.location_id = ${locationId}::uuid AND r.id = ANY(${linked}::uuid[])`.execute(trx);
        for (const row of rows.rows) {
          reservations.set(row.id, {
            id: row.id,
            status: row.booking_status,
            date: row.local_date,
            time: row.local_time,
            partySize: row.party_size,
          });
        }
      }
      // The independent count: online widget bookings made in the period, once measuring had started, that are
      // (or were) confirmed. A declined request also ends cancelled; FEAT-039 § 6 names that limit.
      const firstEvent = await trx
        .selectFrom('booking_attempt_event')
        .select((eb) => eb.fn.min('occurred_at').as('first'))
        .where('location_id', '=', locationId)
        .executeTakeFirst();
      const widgetBookings = firstEvent?.first
        ? await sql<{ id: string }>`
            SELECT r.id FROM reservation r
             WHERE r.location_id = ${locationId}::uuid
               AND r.channel = 'online' AND r.source = 'widget'
               AND r.booking_status IN ('confirmed', 'no_show', 'cancelled')
               AND r.created_at >= ${firstEvent.first}
               AND (r.created_at AT TIME ZONE ${timezone})::date BETWEEN ${query.from}::date AND ${query.to}::date`.execute(
            trx,
          )
        : { rows: [] };
      return analyse({
        locationId,
        timeZone: timezone,
        query,
        enabled: this.measures(locationId),
        now: this.clock.now(),
        events: events.rows.map((row) => ({
          attemptId: row.attempt_id,
          queryId: row.query_id,
          kind: row.kind,
          at: new Date(row.occurred_at),
          device: row.device,
          date: row.service_date,
          partySize: row.party_size,
          preference: row.preference,
          desiredTime: row.desired_time,
          offeredTimes: row.kind === 'availability_returned' || row.offered_times?.length ? row.offered_times : null,
          dayStatus: row.day_status,
          withheld: row.withheld,
          chosenTime: row.chosen_time,
          errorCode: row.error_code,
          reservationId: row.reservation_id,
          bookingStatus: row.booking_status,
        })),
        reservations,
        widgetBookingIds: widgetBookings.rows.map((row) => row.id),
      });
    });
  }
}
