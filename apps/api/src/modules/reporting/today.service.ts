import { Inject, Injectable } from '@nestjs/common';
import type { TodayOverview } from '@guestit/contracts';
import { addDays, localDateAt } from '@guestit/backend';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { TenantContext } from '../../database/tenant-context';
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
}
