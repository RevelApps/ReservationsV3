import { Inject, Injectable } from '@nestjs/common';
import type { LocationAdvice, ReportQuery } from '@guestit/contracts';
import { addDays } from '@guestit/backend';
import { sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { loadAvailabilityInput } from '../availability/availability-records';
import { ScopedRepository } from '../tenancy/scoped-repository';
import { type Demand, minimumAdvice, settingsAdvice, signalAdvice } from './advice-rules';

/** The searches of the four weeks before today stand next to the advice. */
const DEMAND_DAYS = 28;
/** No-shows are judged per weekday over this many days before today. */
const NO_SHOW_DAYS = 90;
/** No party size above this is looked at, whatever the online maximum. */
const MAX_PARTY = 20;

/**
 * The watcher (FEAT-037; register DR-197). Read only: it asks the booking
 * engine what a guest would be offered online on the dates of the period
 * that have bookings, and what would be offered if a minimum allowed the
 * party; it changes nothing. No guest data leaves the database.
 */
@Injectable()
export class AdviceService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    super(database);
  }

  location(scope: TenantContext, query: ReportQuery): Promise<LocationAdvice> {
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
      const now = this.clock.now();
      const input = await loadAvailabilityInput(
        trx,
        scope,
        query.from,
        query.to,
        { partySize: 2, channel: 'online' },
        now,
      );
      const today = now.toISOString().slice(0, 10);
      const [booked, searches] = await Promise.all([
        sql<{ date: string }>`
          SELECT DISTINCT to_char(business_date, 'YYYY-MM-DD') AS date
            FROM reservation
           WHERE location_id = ${locationId}
             AND business_date BETWEEN ${query.from}::date AND ${query.to}::date
             AND booking_status NOT IN ('cancelled', 'no_show')
           ORDER BY 1`.execute(trx),
        trx
          .selectFrom('availability_demand')
          .select([
            'party_size',
            sql<number>`sum(requests)::int`.as('requests'),
            sql<number>`sum(rejected)::int`.as('rejected'),
          ])
          .where('location_id', '=', locationId)
          .where('business_date', '>=', addDays(today, -DEMAND_DAYS) as never)
          .where('business_date', '<', today as never)
          .groupBy('party_size')
          .execute(),
      ]);
      const dates = booked.rows.map((row) => row.date);
      const demand = new Map<number, Demand>(
        searches.map((row) => [row.party_size, { requests: row.requests, rejected: row.rejected }]),
      );
      const largest = Math.min(input.settings.onlineMaxParty, MAX_PARTY);
      // From two: what holds a single guest back holds a pair back too, and the advice would repeat.
      const sizes = Array.from({ length: Math.max(0, largest - 1) }, (_, i) => i + 2);
      const minimum = minimumAdvice(input, dates, sizes, demand);
      const history = await this.history(trx, locationId, today, demand);
      const advised = new Set(minimum.map((item) => item.partySize ?? 0));
      const items = [...minimum, ...settingsAdvice(input.world), ...signalAdvice(input.world, history, advised)];
      return { locationId, from: query.from, to: query.to, datesChecked: dates.length, items };
    });
  }

  /** What happened before today, as counts only (FEAT-037 part 3): bookings and used tables, no-shows per weekday. */
  private async history(trx: Transaction<DB>, locationId: string, today: string, demand: Map<number, Demand>) {
    const since = addDays(today, -DEMAND_DAYS);
    const [bookings, used, weekdays] = await Promise.all([
      sql<{ n: number }>`
        SELECT count(*)::int AS n FROM reservation
         WHERE location_id = ${locationId} AND business_date >= ${since}::date AND business_date < ${today}::date
           AND booking_status NOT IN ('cancelled')`.execute(trx),
      sql<{ id: string }>`
        SELECT a.table_id AS id FROM table_assignment a
         WHERE a.location_id = ${locationId} AND a.active AND a.table_id IS NOT NULL
           AND a.starts_at >= ${since}::date AND a.starts_at < ${today}::date
        UNION
        SELECT ct.table_id FROM table_assignment a JOIN combination_table ct ON ct.combination_id = a.combination_id
         WHERE a.location_id = ${locationId} AND a.active
           AND a.starts_at >= ${since}::date AND a.starts_at < ${today}::date`.execute(trx),
      sql<{ weekday: number; noShows: number; settled: number }>`
        SELECT extract(isodow FROM business_date)::int AS weekday,
               (count(*) FILTER (WHERE booking_status = 'no_show'))::int AS "noShows",
               count(*)::int AS settled
          FROM reservation
         WHERE location_id = ${locationId}
           AND business_date >= ${addDays(today, -NO_SHOW_DAYS)}::date AND business_date < ${today}::date
           AND (booking_status = 'no_show' OR (booking_status = 'confirmed' AND visit_status IN ('arrived', 'seated', 'done')))
         GROUP BY 1`.execute(trx),
    ]);
    return {
      demand,
      bookings: bookings.rows[0]?.n ?? 0,
      usedTableIds: new Set(used.rows.map((row) => row.id)),
      weekdays: weekdays.rows,
    };
  }
}
