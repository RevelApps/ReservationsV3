import { Inject, Injectable } from '@nestjs/common';
import type { LocationReport, OrganisationReport, ReportQuery } from '@guestit/contracts';
import { addDays } from '@guestit/backend';
import { sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import {
  loadExceptions,
  loadServices,
  loadSettings,
  toDateException,
  toWeekService,
} from '../services/service-records';
import { ScopedRepository } from '../tenancy/scoped-repository';
import { computeLocation, figuresOf, type LocationSetup, merge, type ReportRow } from './report-rules';

/**
 * Reporting (block B21a; REP-001..004; register DR-88). Read only. One query
 * reads the period's reservations (with the tables of their active
 * assignment); the figures follow the definitions in `report-rules.ts`. The
 * location report needs the location in the caller's organisation (404
 * otherwise); the organisation report reads every location in one tenant
 * transaction without a location (row-level security keeps it to the
 * organisation).
 */
@Injectable()
export class ReportingService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    super(database);
  }

  location(scope: TenantContext, query: ReportQuery): Promise<LocationReport> {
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
      const [rows, setup] = await Promise.all([
        this.rows(trx, [locationId], query),
        this.setup(trx, locationId, query),
      ]);
      const computed = computeLocation(rows.get(locationId) ?? [], setup, query.from, query.to, this.clock.now());
      return {
        locationId,
        from: query.from,
        to: query.to,
        figures: figuresOf(computed.acc),
        guestsPerWeekday: computed.guestsPerWeekday,
        arrivals: computed.arrivals,
        sources: computed.sources.map((entry) => ({
          ...entry,
          source: entry.source as LocationReport['sources'][number]['source'],
        })),
        days: computed.days,
        noShowGuests: computed.noShowGuests,
      };
    });
  }

  organisation(scope: TenantContext, query: ReportQuery): Promise<OrganisationReport> {
    return this.inScope(scope, async (trx) => {
      const organisation = await trx
        .selectFrom('organisation')
        .select('id')
        .where('id', '=', scope.organisationId)
        .executeTakeFirst();
      if (!organisation) throw ApiError.notFound();
      const locations = await trx
        .selectFrom('location')
        .select(['id', 'name'])
        .where(this.organisationFilter('location', scope))
        .where('archived_at', 'is', null)
        .orderBy('name')
        .orderBy('id')
        .execute();
      const rows = await this.rows(
        trx,
        locations.map((l) => l.id),
        query,
      );
      const now = this.clock.now();
      const parts = [];
      for (const location of locations) {
        const setup = await this.setup(trx, location.id, query);
        const computed = computeLocation(rows.get(location.id) ?? [], setup, query.from, query.to, now);
        parts.push({ location, acc: computed.acc });
      }
      return {
        organisationId: scope.organisationId,
        from: query.from,
        to: query.to,
        locations: parts.map(({ location, acc }) => ({
          locationId: location.id,
          name: location.name,
          figures: figuresOf(acc),
        })),
        total: figuresOf(merge(parts.map((part) => part.acc))),
      };
    });
  }

  /** The period's reservations per location, with the tables of the active assignment (also block B21b). */
  async rows(trx: Transaction<DB>, locationIds: string[], query: ReportQuery): Promise<Map<string, ReportRow[]>> {
    const byLocation = new Map<string, ReportRow[]>();
    if (locationIds.length === 0) return byLocation;
    const result = await sql<{
      location_id: string;
      business_date: string;
      local_date: string;
      local_time: string;
      start_ms: number;
      party_size: number;
      duration_min: number;
      booking_status: string;
      visit_status: string;
      seated_ms: number | null;
      left_ms: number | null;
      source: string;
      guest_id: string | null;
      table_ids: string[];
    }>`
      SELECT r.location_id, r.business_date::text AS business_date,
             to_char(r.start_at AT TIME ZONE r.time_zone, 'YYYY-MM-DD') AS local_date,
             to_char(r.start_at AT TIME ZONE r.time_zone, 'HH24:MI') AS local_time,
             -- Instants as epoch milliseconds: a year has 160,000 of them, and parsing numbers is far cheaper.
             (extract(epoch FROM r.start_at) * 1000)::float8 AS start_ms, r.party_size, r.duration_min,
             r.booking_status, r.visit_status,
             (extract(epoch FROM r.seated_at) * 1000)::float8 AS seated_ms,
             (extract(epoch FROM r.left_at) * 1000)::float8 AS left_ms, r.source, r.guest_id,
             CASE WHEN a.table_id IS NOT NULL THEN ARRAY[a.table_id::text]
                  WHEN a.combination_id IS NOT NULL THEN
                    ARRAY(SELECT ct.table_id::text FROM combination_table ct
                           WHERE ct.combination_id = a.combination_id ORDER BY ct.table_id)
                  ELSE ARRAY[]::text[] END AS table_ids
        FROM reservation r
        LEFT JOIN table_assignment a ON a.reservation_id = r.id AND a.active
       WHERE r.location_id = ANY(${locationIds}::uuid[])
         AND r.business_date BETWEEN ${query.from}::date AND ${query.to}::date
         -- Block B25 (register DR-103 interpretation 17): a reservation an import created and its
         -- rollback took back (cancelled, or found cancelled) never happened: no report, no prediction.
         AND NOT (r.source = 'import' AND EXISTS (
               SELECT 1 FROM provenance p
                WHERE p.entity_type = 'reservation' AND p.entity_id = r.id AND p.action = 'created'
                  AND p.rollback_result IN ('reverted', 'unchanged')))`.execute(trx);
    for (const row of result.rows) {
      const list = byLocation.get(row.location_id) ?? [];
      list.push({
        businessDate: row.business_date,
        localDate: row.local_date,
        localTime: row.local_time,
        startAt: new Date(row.start_ms),
        partySize: row.party_size,
        durationMinutes: row.duration_min,
        bookingStatus: row.booking_status,
        visitStatus: row.visit_status,
        seatedAt: row.seated_ms === null ? null : new Date(row.seated_ms),
        leftAt: row.left_ms === null ? null : new Date(row.left_ms),
        source: row.source,
        guestId: row.guest_id,
        tableIds: row.table_ids,
      });
      byLocation.set(row.location_id, list);
    }
    return byLocation;
  }

  /** Services, exceptions, seats and the default stay of one location (also block B21b). */
  async setup(trx: Transaction<DB>, locationId: string, query: ReportQuery): Promise<LocationSetup> {
    const [services, exceptions, settings, seats] = await Promise.all([
      loadServices(trx, locationId, { includeArchived: true }),
      loadExceptions(trx, locationId, { from: addDays(query.from, -1), to: query.to, includeArchived: false }),
      loadSettings(trx, locationId),
      trx
        .selectFrom('floor_table')
        .select(sql<number>`coalesce(sum(seats), 0)::int`.as('seats'))
        .where('location_id', '=', locationId)
        .where('archived_at', 'is', null)
        .executeTakeFirstOrThrow(),
    ]);
    return {
      services: services.map(toWeekService),
      exceptions: exceptions.map(toDateException),
      seats: seats.seats,
      defaultStayMinutes: settings.defaultStayMinutes,
    };
  }
}
