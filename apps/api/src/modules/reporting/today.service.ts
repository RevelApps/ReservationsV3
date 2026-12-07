import { Inject, Injectable } from '@nestjs/common';
import type { DayStrip, TodayOverview } from '@guestit/contracts';
import { addDays, localDateAt } from '@guestit/backend';
import { sql } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { TenantContext } from '../../database/tenant-context';
import { ServicesRepository } from '../services/services.repository';
import { ScopedRepository } from '../tenancy/scoped-repository';
import { computeLocation } from './report-rules';
import { ReportingService } from './reporting.service';
import { guestsByTime, todayFigures } from './today-rules';

/**
 * The Today screen (FEAT-014 item 4, FEAT-017; register DR-144, DR-154): the
 * figures of one business date beside those of the same weekday a week
 * earlier, and guests at the table through the day. Read only; it reuses the
 * reporting rows and rules, so the numbers match Reports.
 */
@Injectable()
export class TodayService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(ReportingService) private readonly reports: ReportingService,
    @Inject(ServicesRepository) private readonly services: ServicesRepository,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    super(database);
  }

  overview(scope: TenantContext, requested: string | undefined): Promise<TodayOverview> {
    const locationId = scope.locationId;
    if (!locationId) throw new Error('route without :locationId');
    return this.inScope(scope, async (trx) => {
      const location = await trx
        .selectFrom('location')
        .select(['id', 'timezone'])
        .where(this.organisationFilter('location', scope))
        .where('id', '=', locationId)
        .executeTakeFirst();
      if (!location) throw ApiError.notFound();
      const date = requested ?? localDateAt(this.clock.now(), location.timezone);
      const comparedWith = addDays(date, -7);
      const query = { from: comparedWith, to: date };
      const [byLocation, setup] = await Promise.all([
        this.reports.rows(trx, [locationId], query),
        this.reports.setup(trx, locationId, query),
      ]);
      const rows = byLocation.get(locationId) ?? [];
      const { days } = computeLocation(rows, setup, comparedWith, date, this.clock.now());
      const occupancyOf = (day: string) => days.find((d) => d.date === day)?.occupancy.rate ?? null;
      const figures = todayFigures(rows, date, occupancyOf(date)) ?? {
        reservations: 0,
        guests: 0,
        occupancy: occupancyOf(date),
        noShows: 0,
      };
      return {
        date,
        comparedWith,
        figures,
        previous: todayFigures(rows, comparedWith, occupancyOf(comparedWith)),
        seats: setup.seats,
        byTime: guestsByTime(rows, date, location.timezone),
      };
    });
  }

  /**
   * The phone Bookings day strip (FEAT-017 item 3): fourteen business dates,
   * each with its live reservations and guests, and closed when no service is
   * open. "Closed" is the operational day's own answer, so it matches the
   * planner.
   */
  async strip(scope: TenantContext, requested: string | undefined): Promise<DayStrip> {
    const locationId = scope.locationId;
    if (!locationId) throw new Error('route without :locationId');
    const today = await this.inScope(scope, async (trx) => {
      const location = await trx
        .selectFrom('location')
        .select(['timezone'])
        .where(this.organisationFilter('location', scope))
        .where('id', '=', locationId)
        .executeTakeFirst();
      if (!location) throw ApiError.notFound();
      return localDateAt(this.clock.now(), location.timezone);
    });
    const from = requested ?? today;
    const dates = Array.from({ length: 14 }, (_, i) => addDays(from, i));
    const counts = await this.inScope(scope, (trx) =>
      trx
        .selectFrom('reservation')
        .select((eb) => [
          sql<string>`to_char(business_date, 'YYYY-MM-DD')`.as('date'),
          eb.fn.countAll<string>().as('reservations'),
          eb.fn.coalesce(eb.fn.sum<string>('party_size'), sql<string>`0`).as('guests'),
        ])
        .where('location_id', '=', locationId)
        .where('booking_status', 'in', ['confirmed', 'request'])
        .where('business_date', '>=', sql<Date>`${from}::date`)
        .where('business_date', '<=', sql<Date>`${dates[13]!}::date`)
        .groupBy('business_date')
        .execute(),
    );
    const days = await Promise.all(dates.map((date) => this.services.operationalDay(scope, date)));
    return {
      from,
      today,
      days: dates.map((date, i) => {
        const count = counts.find((c) => c.date === date);
        const services = days[i]!.services;
        return {
          date,
          reservations: Number(count?.reservations ?? 0),
          guests: Number(count?.guests ?? 0),
          closed: services.length === 0 || services.every((service) => service.closed),
        };
      }),
    };
  }
}
