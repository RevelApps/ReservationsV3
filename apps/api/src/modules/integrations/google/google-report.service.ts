import { Inject, Injectable } from '@nestjs/common';
import type { ChannelReport, ChannelReportQuery, GoogleOrigin } from '@guestit/contracts';
import { sql } from 'kysely';
import { ApiError } from '../../../common/api-error';
import { DATABASE } from '../../../database/database.module';
import type { Database } from '../../../database/database';
import type { TenantContext } from '../../../database/tenant-context';
import { ScopedRepository } from '../../tenancy/scoped-repository';

/**
 * Google as a channel (block B33; FEAT-009 P11; report.read), over business
 * dates. Origin `link`: an online booking with the detail the public path
 * writes (`link`, or `google` from block B37; DR-96); every other Google
 * booking was marked by staff — `unknown`. Guests, weekdays and hours count
 * confirmed and requested bookings; cancellations and no-shows are counted
 * separately. Revenue is null: no till data exists yet (FEAT-009 O12). No
 * commission or conversion estimates.
 */
@Injectable()
export class GoogleReportService extends ScopedRepository {
  constructor(@Inject(DATABASE) database: Database | null) {
    super(database);
  }

  report(scope: TenantContext, query: ChannelReportQuery): Promise<ChannelReport> {
    const locationId = scope.locationId;
    if (!locationId) throw new Error('route without :locationId');
    return this.inScope(scope, async (trx) => {
      const location = await trx
        .selectFrom('location')
        .select('id')
        .where(this.organisationFilter('location', scope))
        .where('id', '=', locationId)
        .executeTakeFirst();
      if (!location) throw ApiError.notFound();
      const period = sql`location_id = ${locationId}::uuid
        AND business_date BETWEEN ${query.from}::date AND ${query.to}::date`;
      const origin = sql`CASE WHEN channel = 'online' AND source_detail IN ('link', 'google') THEN 'link' ELSE 'unknown' END`;
      const live = sql`booking_status IN ('confirmed', 'request')`;
      const [origins, weekdays, hours, all] = await Promise.all([
        sql<{ origin: GoogleOrigin; reservations: number; guests: number; cancellations: number; no_shows: number }>`
          SELECT ${origin} AS origin,
                 count(*) FILTER (WHERE booking_status <> 'cancelled')::int AS reservations,
                 coalesce(sum(party_size) FILTER (WHERE ${live}), 0)::int AS guests,
                 count(*) FILTER (WHERE booking_status = 'cancelled')::int AS cancellations,
                 count(*) FILTER (WHERE booking_status = 'no_show')::int AS no_shows
            FROM reservation WHERE ${period} AND source = 'google'
           GROUP BY 1`.execute(trx),
        sql<{ day: number; guests: number }>`
          SELECT extract(isodow FROM business_date)::int AS day, sum(party_size)::int AS guests
            FROM reservation WHERE ${period} AND source = 'google' AND ${live}
           GROUP BY 1`.execute(trx),
        sql<{ hour: number; guests: number }>`
          SELECT extract(hour FROM start_at AT TIME ZONE time_zone)::int AS hour, sum(party_size)::int AS guests
            FROM reservation WHERE ${period} AND source = 'google' AND ${live}
           GROUP BY 1`.execute(trx),
        sql<{ n: number }>`
          SELECT count(*)::int AS n FROM reservation WHERE ${period} AND booking_status <> 'cancelled'`.execute(trx),
      ]);
      const byOrigin = new Map(origins.rows.map((row) => [row.origin, row]));
      const weekdayGuests = Array.from({ length: 7 }, () => 0);
      for (const row of weekdays.rows) weekdayGuests[row.day - 1] = row.guests;
      const hourGuests = Array.from({ length: 24 }, () => 0);
      for (const row of hours.rows) hourGuests[row.hour] = row.guests;
      return {
        from: query.from,
        to: query.to,
        origins: (['link', 'unknown'] as const).map((key) => {
          const row = byOrigin.get(key);
          return {
            origin: key,
            reservations: row?.reservations ?? 0,
            guests: row?.guests ?? 0,
            cancellations: row?.cancellations ?? 0,
            noShows: row?.no_shows ?? 0,
          };
        }),
        weekdays: weekdayGuests,
        hours: hourGuests,
        allReservations: all.rows[0]?.n ?? 0,
        revenue: null,
      };
    });
  }
}
