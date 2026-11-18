import { Inject, Injectable } from '@nestjs/common';
import type { OptimizerKpis, ReportQuery } from '@guestit/contracts';
import { sql } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { TenantContext } from '../../database/tenant-context';
import { loadSettings, toStaySettings } from '../services/service-records';
import { ScopedRepository } from '../tenancy/scoped-repository';
import { computeKpis, type DecisionCounts } from './optimizer-kpi-rules';
import { ReportingService } from './reporting.service';

/**
 * Optimizer KPIs and prediction calibration (block B21b; OPT-010, PRED-005;
 * register DR-88 c). Read only. The period is the business dates of the
 * reservations; decisions and predictions count with their reservation's
 * business date. A prediction counts only when it was recorded before the
 * visit (seating for the stay, arrival for a no-show).
 */
@Injectable()
export class OptimizerKpiService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(ReportingService) private readonly reporting: ReportingService,
  ) {
    super(database);
  }

  location(scope: TenantContext, query: ReportQuery): Promise<OptimizerKpis> {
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
      const [rows, setup, settings, tables, decisions, demand, durations, calibration] = await Promise.all([
        this.reporting.rows(trx, [locationId], query),
        this.reporting.setup(trx, locationId, query),
        loadSettings(trx, locationId),
        trx
          .selectFrom('floor_table')
          .select(['id', 'seats', 'archived_at'])
          .where('location_id', '=', locationId)
          .execute(),
        sql<DecisionCounts>`
            WITH d AS (
              SELECT d.id, d.reservation_id, d.occurred_at, d.kind, d.origin, d.staff_override,
                     coalesce(jsonb_array_length(d.moves_json), 0) AS ignored_moves,
                     coalesce(t.seats, c.seats) AS seats
                FROM optimizer_decision d
                JOIN reservation r ON r.id = d.reservation_id AND r.location_id = d.location_id
                LEFT JOIN floor_table t ON d.seat_json->>'type' = 'table' AND t.id = (d.seat_json->>'id')::uuid
                LEFT JOIN table_combination c
                  ON d.seat_json->>'type' = 'combination' AND c.id = (d.seat_json->>'id')::uuid
               WHERE d.location_id = ${locationId}
                 AND r.business_date BETWEEN ${query.from}::date AND ${query.to}::date),
            a AS (
              SELECT origin, staff_override, seats,
                     lag(seats) OVER (PARTITION BY reservation_id ORDER BY occurred_at, id) AS before_seats,
                     row_number() OVER (PARTITION BY reservation_id ORDER BY occurred_at, id) AS n
                FROM d WHERE kind = 'assignment'),
            moves AS (
              SELECT greatest(0, before_seats - seats) AS freed FROM a
               WHERE origin = 'optimizer' AND n > 1 AND seats IS NOT NULL AND before_seats IS NOT NULL)
            SELECT (SELECT count(*) FROM a WHERE origin = 'optimizer')::int AS applied,
                   (SELECT coalesce(sum(ignored_moves), 0) FROM d WHERE kind = 'ignored')::int AS ignored,
                   (SELECT count(*) FROM a WHERE origin = 'staff')::int AS staff,
                   (SELECT count(*) FROM a WHERE origin = 'staff' AND staff_override)::int AS overridden,
                   (SELECT coalesce(sum(freed), 0) FROM moves)::int AS "unlockedSeats",
                   (SELECT count(*) FROM moves)::int AS "unlockMoves"`.execute(trx),
        trx
          .selectFrom('availability_demand')
          .select([
            sql<number>`coalesce(sum(requests), 0)::int`.as('requests'),
            sql<number>`coalesce(sum(rejected), 0)::int`.as('rejected'),
          ])
          .where('location_id', '=', locationId)
          .where('business_date', '>=', query.from as never)
          .where('business_date', '<=', query.to as never)
          .executeTakeFirstOrThrow(),
        sql<{ absolute_minutes: string | null; stays: number; versions: string[] }>`
          WITH m AS (
            SELECT r.id, r.seated_at, extract(epoch FROM (r.left_at - r.seated_at)) / 60 AS minutes
              FROM reservation r
             WHERE r.location_id = ${locationId}
               AND r.business_date BETWEEN ${query.from}::date AND ${query.to}::date
               AND r.seated_at IS NOT NULL AND r.left_at > r.seated_at),
          p AS (
            SELECT DISTINCT ON (p.subject_id) p.subject_id, p.value, p.model_version
              FROM prediction p JOIN m ON m.id = p.subject_id
             WHERE p.location_id = ${locationId} AND p.kind = 'duration' AND p.created_at <= m.seated_at
             ORDER BY p.subject_id, p.created_at DESC, p.id DESC)
          SELECT sum(abs(p.value - m.minutes)) AS absolute_minutes, count(*)::int AS stays,
                 coalesce(array_agg(DISTINCT p.model_version) FILTER (WHERE p.model_version IS NOT NULL), '{}')
                   AS versions
            FROM p JOIN m ON m.id = p.subject_id`.execute(trx),
        sql<{ bucket: number; predictions: number; predicted_sum: string; actual_sum: number; versions: string[] }>`
          WITH s AS (
            SELECT r.id, r.start_at, r.booking_status
              FROM reservation r
             WHERE r.location_id = ${locationId}
               AND r.business_date BETWEEN ${query.from}::date AND ${query.to}::date
               AND r.start_at <= ${now}::timestamptz
               AND r.booking_status <> 'cancelled'),
          p AS (
            SELECT DISTINCT ON (p.subject_id) p.subject_id, p.value, p.model_version, s.booking_status
              FROM prediction p JOIN s ON s.id = p.subject_id
             WHERE p.location_id = ${locationId} AND p.kind = 'no_show' AND p.created_at <= s.start_at
             ORDER BY p.subject_id, p.created_at DESC, p.id DESC)
          SELECT least(floor(value * 10), 9)::int AS bucket, count(*)::int AS predictions,
                 sum(value) AS predicted_sum,
                 count(*) FILTER (WHERE booking_status = 'no_show')::int AS actual_sum,
                 array_agg(DISTINCT model_version) AS versions
            FROM p GROUP BY 1`.execute(trx),
      ]);
      const kpis = computeKpis({
        rows: rows.get(locationId) ?? [],
        setup: {
          ...setup,
          stay: toStaySettings(settings),
          tables: tables.map((t) => ({ id: t.id, seats: t.seats, archived: t.archived_at !== null })),
        },
        from: query.from,
        to: query.to,
        now,
        decisions: decisions.rows[0]!,
        demand,
        durationError: {
          absoluteMinutes: Number(durations.rows[0]?.absolute_minutes ?? 0),
          stays: durations.rows[0]?.stays ?? 0,
        },
        calibration: calibration.rows.map((group) => ({
          bucket: group.bucket,
          predictions: group.predictions,
          predictedSum: Number(group.predicted_sum),
          actualSum: group.actual_sum,
        })),
        modelVersions: [...(durations.rows[0]?.versions ?? []), ...calibration.rows.flatMap((group) => group.versions)],
      });
      return { locationId, from: query.from, to: query.to, ...kpis };
    });
  }
}
