import { Inject, Injectable } from '@nestjs/common';
import type { ExperienceReport, ExperienceReportQuery } from '@guestit/contracts';
import { addDays, localDateAt, weekdayOf } from '@guestit/backend';
import { sql } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { TenantContext } from '../../database/tenant-context';
import { classifier } from '../reporting/report-rules';
import { ReportingService } from '../reporting/reporting.service';
import { ScopedRepository } from '../tenancy/scoped-repository';
import { loadExperiences } from './experience-records';
import type { Experience } from './experience-rules';

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const round = (value: number, places = 2) => Math.round(value * 10 ** places) / 10 ** places;

/**
 * The Booking Experience report (block B32; FEAT-007 P12, S16; report.read).
 * Figures equal the stored data: shown and selected from the booking page's
 * signals (indicative; P13, DR-19), booked from live agreements, issued and
 * the estimated cost from applied redemptions × the unit cost frozen in each
 * agreement. Per evening: the first round (live arrivals inside the
 * experience window), how many carried an experience, and that service's
 * table rounds by the *Table turns* rule of the location report. It shows a
 * correlation, never proof, and no revenue figure (S12; OPT-010 precedent).
 */
@Injectable()
export class ExperienceReportService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(ReportingService) private readonly reporting: ReportingService,
  ) {
    super(database);
  }

  report(scope: TenantContext, query: ExperienceReportQuery): Promise<ExperienceReport> {
    const locationId = scope.locationId;
    if (!locationId) throw new Error('route without :locationId');
    return this.inScope(scope, async (trx) => {
      const location = await trx
        .selectFrom('location')
        .select('timezone')
        .where(this.organisationFilter('location', scope))
        .where('id', '=', locationId)
        .executeTakeFirst();
      if (!location) throw ApiError.notFound();
      const experiences = await loadExperiences(trx, locationId);
      const [signals, agreements, rows, setup] = await Promise.all([
        sql<{ experience_id: string; shown: number; selected: number }>`
          SELECT experience_id,
                 count(*) FILTER (WHERE kind = 'shown')::int AS shown,
                 count(*) FILTER (WHERE kind = 'selected')::int AS selected
            FROM booking_experience_event
           WHERE location_id = ${locationId} AND stat_date BETWEEN ${query.from}::date AND ${query.to}::date
           GROUP BY experience_id`.execute(trx),
        sql<{
          experience_id: string;
          booked: number;
          other_time: number;
          issued: number;
          cost: string;
        }>`
          SELECT x.experience_id,
                 count(*) FILTER (WHERE x.status = 'active' AND r.booking_status IN ('confirmed', 'request'))::int AS booked,
                 count(*) FILTER (WHERE x.status = 'active' AND r.booking_status IN ('confirmed', 'request')
                                  AND x.booked_time <> x.original_time)::int AS other_time,
                 coalesce(sum(u.used), 0)::int AS issued,
                 coalesce(sum(u.used * x.reward_unit_cost), 0)::numeric(12, 2)::text AS cost
            FROM reservation_experience x
            JOIN reservation r ON r.id = x.reservation_id AND r.location_id = x.location_id
            LEFT JOIN LATERAL (
              SELECT coalesce(sum(b.quantity), 0) AS used FROM benefit_redemption b
               WHERE b.reservation_id = x.reservation_id AND b.location_id = x.location_id AND b.status = 'applied'
            ) u ON true
           WHERE x.location_id = ${locationId} AND x.booked_date BETWEEN ${query.from}::date AND ${query.to}::date
           GROUP BY x.experience_id`.execute(trx),
        sql<{
          business_date: string;
          local_date: string;
          local_time: string;
          booking_status: string;
          table_ids: string[];
          experience_id: string | null;
        }>`
          SELECT r.business_date::text AS business_date,
                 to_char(r.start_at AT TIME ZONE r.time_zone, 'YYYY-MM-DD') AS local_date,
                 to_char(r.start_at AT TIME ZONE r.time_zone, 'HH24:MI') AS local_time,
                 r.booking_status,
                 CASE WHEN a.table_id IS NOT NULL THEN ARRAY[a.table_id::text]
                      WHEN a.combination_id IS NOT NULL THEN
                        ARRAY(SELECT ct.table_id::text FROM combination_table ct
                               WHERE ct.combination_id = a.combination_id ORDER BY ct.table_id)
                      ELSE ARRAY[]::text[] END AS table_ids,
                 (SELECT x.experience_id FROM reservation_experience x
                   WHERE x.reservation_id = r.id AND x.location_id = r.location_id AND x.status = 'active') AS experience_id
            FROM reservation r
            LEFT JOIN table_assignment a ON a.reservation_id = r.id AND a.active
           WHERE r.location_id = ${locationId}
             AND r.business_date BETWEEN ${query.from}::date AND ${query.to}::date
             AND r.booking_status IN ('confirmed', 'request')`.execute(trx),
        this.reporting.setup(trx, locationId, { from: query.from, to: query.to }),
      ]);
      const signalOf = new Map(signals.rows.map((row) => [row.experience_id, row]));
      const agreementOf = new Map(agreements.rows.map((row) => [row.experience_id, row]));
      const items = experiences.map((x) => {
        const signal = signalOf.get(x.id);
        const agreed = agreementOf.get(x.id);
        return {
          experienceId: x.id,
          name: x.name,
          status: x.status,
          shown: signal?.shown ?? 0,
          selected: signal?.selected ?? 0,
          booked: agreed?.booked ?? 0,
          bookedOtherTime: agreed?.other_time ?? 0,
          issued: agreed?.issued ?? 0,
          estimatedCost: Number(agreed?.cost ?? 0).toFixed(2),
        };
      });

      // ---- per evening (prototype `bxAvonden`) ----
      const today = localDateAt(this.clock.now(), location.timezone);
      const classify = classifier(setup);
      const byDate = new Map<string, typeof rows.rows>();
      for (const row of rows.rows) {
        const list = byDate.get(row.business_date) ?? [];
        list.push(row);
        byDate.set(row.business_date, list);
      }
      const evenings: ExperienceReport['evenings'] = [];
      const last = query.to < today ? query.to : today;
      for (let date = query.from; date <= last; date = addDays(date, 1)) {
        const day = byDate.get(date) ?? [];
        const applying = experiences.filter((x) => appliesThatDay(x, date));
        const used = experiences.filter((x) => day.some((row) => row.experience_id === x.id));
        const source = applying.length > 0 ? applying : used;
        if (source.length === 0) continue;
        const from = Math.min(...source.map((x) => minutesOf(x.windowStart)));
        const to = Math.max(...source.map((x) => minutesOf(x.windowEnd)));
        const early = day.filter((row) => minutesOf(row.local_time) >= from && minutesOf(row.local_time) <= to);
        // The service the window opens in; its table rounds by the Table turns rule (REP-002).
        const windowStart = source.find((x) => minutesOf(x.windowStart) === from)!.windowStart;
        const service = classify({ businessDate: date, localDate: date, localTime: windowStart });
        let turns: number | null = null;
        if (service) {
          const inService = day.filter((row) => {
            const hit = classify({
              businessDate: row.business_date,
              localDate: row.local_date,
              localTime: row.local_time,
            });
            return hit?.day.service.id === service.day.service.id && row.table_ids.length > 0;
          });
          const tables = new Set(inService.flatMap((row) => row.table_ids));
          if (tables.size > 0) turns = round(inService.length / tables.size);
        }
        evenings.push({
          date,
          windowStart: source.find((x) => minutesOf(x.windowStart) === from)!.windowStart,
          windowEnd: source.find((x) => minutesOf(x.windowEnd) === to)!.windowEnd,
          firstRound: early.length,
          withExperience: early.filter((row) => row.experience_id !== null).length,
          turns,
        });
      }
      return { from: query.from, to: query.to, items, evenings };
    });
  }
}

/** An active experience on its weekday, inside its validity dates and not excluded (prototype `bxAvonden`). */
function appliesThatDay(x: Experience, date: string): boolean {
  if (x.status !== 'active') return false;
  if (x.weekdays.length > 0 && !x.weekdays.includes(weekdayOf(date))) return false;
  if (x.validFrom && date < x.validFrom) return false;
  if (x.validUntil && date > x.validUntil) return false;
  return !x.excludedDates.includes(date);
}
