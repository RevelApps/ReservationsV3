import { Inject, Injectable, Logger } from '@nestjs/common';
import type { AdviceItem, AdviceSummary, AdviceSummaryQuery, LocationAdvice, ReportQuery } from '@guestit/contracts';
import { addDays, adviceFacts, boundaryInstant, type AdviceWriter, adviceWriterFromEnv } from '@guestit/backend';
import { sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { loadAvailabilityInput } from '../availability/availability-records';
import { ScopedRepository } from '../tenancy/scoped-repository';
import {
  type Demand,
  hindsightAdvice,
  minimumAdvice,
  type Refused,
  settingsAdvice,
  signalAdvice,
} from './advice-rules';

/** The searches of the four weeks before today stand next to the advice. */
const DEMAND_DAYS = 28;
/** A worded summary is kept this long per location, period and set of facts, so a page load costs no call. */
const SUMMARY_TTL_MS = 6 * 60 * 60_000;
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
  private readonly logger = new Logger(AdviceService.name);
  /** FEAT-037 part 4: null = Claude is off (the default; DR-23). Read once; a bad setting is simply off. */
  private readonly writer: AdviceWriter | null = adviceWriterFromEnv(process.env);
  private readonly summaries = new Map<string, { at: number; text: string | null }>();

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
      const hindsight = await this.hindsight(trx, scope, locationId, today, now);
      const advised = new Set(minimum.map((item) => item.partySize ?? 0));
      const items = [
        ...hindsight,
        ...minimum,
        ...settingsAdvice(input.world),
        ...signalAdvice(input.world, history, advised),
      ];
      return { locationId, from: query.from, to: query.to, datesChecked: dates.length, items };
    });
  }

  /**
   * FEAT-039, looking back over the demand period: per past date and party size, the widget attempts whose
   * last answer left times out by a table rule and that booked nothing, judged against the bookings as they
   * ended up (`hindsightAdvice`). Nothing is read when the booking analysis recorded no such attempt.
   */
  private async hindsight(
    trx: Transaction<DB>,
    scope: TenantContext,
    locationId: string,
    today: string,
    now: Date,
  ): Promise<AdviceItem[]> {
    const first = addDays(today, -DEMAND_DAYS);
    const rows = await sql<Refused>`
      WITH last_answer AS (
        SELECT DISTINCT ON (attempt_id) attempt_id, service_date, party_size, withheld
          FROM booking_attempt_event
         WHERE location_id = ${locationId}
           AND kind = 'availability_returned'
           AND service_date >= ${first}::date AND service_date < ${today}::date
           AND party_size IS NOT NULL
         ORDER BY attempt_id, occurred_at DESC
      )
      SELECT to_char(a.service_date, 'YYYY-MM-DD') AS date,
             a.party_size::int AS "partySize",
             count(*)::int AS attempts,
             sum(a.party_size)::int AS guests
        FROM last_answer a
       WHERE COALESCE((a.withheld ->> 'table_rule')::int, 0) > 0
         AND NOT EXISTS (
           SELECT 1 FROM booking_attempt_event b
            WHERE b.location_id = ${locationId}
              AND b.attempt_id = a.attempt_id
              AND b.kind = 'booking_confirmed')
       GROUP BY 1, 2
       ORDER BY 1, 2`.execute(trx);
    if (rows.rows.length === 0) return [];
    const input = await loadAvailabilityInput(
      trx,
      scope,
      first,
      addDays(today, -1),
      { partySize: 2, channel: 'online' },
      now,
    );
    // As if the guest asked at noon the day before: every time of the date is still ahead.
    return hindsightAdvice(input, rows.rows, (date) => boundaryInstant(addDays(date, -1), '12:00', input.timeZone));
  }

  /**
   * FEAT-037 part 4: Claude words the advice. Off, failed or declined = not
   * available; it never fails the request and never blocks the card. Only the
   * allowlisted facts are sent (`adviceFacts`).
   */
  async summary(scope: TenantContext, query: AdviceSummaryQuery): Promise<AdviceSummary> {
    if (!this.writer) return { available: false, text: null };
    const advice = await this.location(scope, { from: query.from, to: query.to });
    const facts = adviceFacts(advice, query.locale);
    const key = `${advice.locationId}|${JSON.stringify(facts)}`;
    const now = this.clock.now().getTime();
    const kept = this.summaries.get(key);
    if (kept && now - kept.at < SUMMARY_TTL_MS) return { available: kept.text !== null, text: kept.text };
    let text: string | null = null;
    try {
      text = await this.writer(facts);
    } catch (error) {
      this.logger.warn(`watcher summary failed: ${error instanceof Error ? error.name : 'error'}`);
    }
    if (this.summaries.size > 500) this.summaries.clear();
    this.summaries.set(key, { at: now, text });
    return { available: text !== null, text };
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
