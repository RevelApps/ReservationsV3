import { Inject, Injectable, Logger } from '@nestjs/common';
import type { PredictionQuery, Predictions } from '@guestit/contracts';
import { localDateAt } from '@guestit/backend';
import { sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { classifier, type LocationSetup } from '../reporting/report-rules';
import { ReportingService } from '../reporting/reporting.service';
import { ScopedRepository } from '../tenancy/scoped-repository';
import {
  type Baselines,
  buildBaselines,
  demandFor,
  emptyBaselines,
  expectedCount,
  historyWindow,
  MODEL_VERSION,
  predictReservation,
  serviceOf,
} from './prediction-rules';

interface Computed {
  baselines: Baselines;
  /** Services and exceptions to classify a reservation; null when the history could not be read. */
  setup: LocationSetup | null;
}

/** Baselines are recomputed at most every 10 minutes per location for recording (they change slowly). */
const CACHE_MS = 10 * 60_000;

export interface RecordInput {
  reservationId: string;
  partySize: number;
  startAt: Date;
  plannedMinutes: number;
  businessDate: string;
  /** Wall-clock arrival in the location's zone. */
  date: string;
  time: string;
}

/**
 * The prediction service (block B21b; PRED-001..005; registers DR-21, DR-89).
 * Advisory only: it reads history and writes its own `prediction` rows,
 * nothing else — no reservation, assignment or capacity is ever changed from
 * here. Recording happens in the transaction of a booking or of a change to
 * its party or time, so the prediction is made before the visit and can be
 * compared with it later (PRED-005). If the baselines cannot be read the
 * booking still goes ahead with the configured duration (AI is never a single
 * point of failure, TABLE-OPTIMIZATION-ARCHITECTURE § 11).
 */
@Injectable()
export class PredictionService extends ScopedRepository {
  private readonly logger = new Logger(PredictionService.name);
  private readonly cache = new Map<string, Computed & { expires: number }>();

  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(ReportingService) private readonly reporting: ReportingService,
  ) {
    super(database);
  }

  /** The advisory predictions of one business date (GET /predictions), from fresh baselines. */
  forDate(scope: TenantContext, query: PredictionQuery): Promise<Predictions> {
    const locationId = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const location = await trx
        .selectFrom('location')
        .select(['id', 'timezone'])
        .where(this.organisationFilter('location', scope))
        .where('id', '=', locationId)
        .executeTakeFirst();
      if (!location) throw ApiError.notFound();
      const now = this.clock.now();
      const today = localDateAt(now, location.timezone);
      const { baselines, setup } = await this.compute(trx, locationId, today, now);
      const wantReservations = query.kind !== 'demand';
      const wantDemand = query.kind === undefined || query.kind === 'demand';
      const rows = wantReservations ? await this.liveOf(trx, locationId, query.date) : [];
      const classify = classifier(setup);
      const reservations = rows.map((row) =>
        predictReservation(baselines, {
          reservationId: row.id,
          partySize: row.party_size,
          serviceId:
            classify({ businessDate: query.date, localDate: row.local_date, localTime: row.local_time })?.day.service
              .id ?? null,
          plannedMinutes: row.duration_min,
        }),
      );
      return {
        locationId,
        date: query.date,
        modelVersion: MODEL_VERSION,
        reservations,
        demand: wantDemand ? demandFor(baselines, query.date) : [],
        expected: {
          reservations: reservations.length,
          noShows: expectedCount(reservations, (p) => p.noShow.probability),
          cancellations: expectedCount(reservations, (p) => p.cancellation.probability),
        },
        baseline: {
          historyFrom: baselines.historyFrom,
          historyTo: baselines.historyTo,
          noShow: baselines.noShow,
          cancellation: baselines.cancellation,
          durations: [...baselines.durations.values()].sort(
            (a, b) => a.name.localeCompare(b.name) || a.band.localeCompare(b.band),
          ),
        },
      };
    });
  }

  /**
   * Records the stay, no-show and cancellation prediction of a reservation in
   * the caller's transaction — once per party size and arrival: a change that
   * keeps both records nothing. A no-show or cancellation probability without
   * history is not recorded (there is nothing to predict with).
   */
  async record(
    trx: Transaction<DB>,
    scope: TenantContext,
    input: RecordInput,
    now: Date,
  ): Promise<{ ids: string[]; durationMinutes: number }> {
    const locationId = locationOf(scope);
    const latest = await trx
      .selectFrom('prediction')
      .select(['id', 'party_size', 'start_at', 'value'])
      .where('location_id', '=', locationId)
      .where('subject_id', '=', input.reservationId)
      .where('kind', '=', 'duration')
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .executeTakeFirst();
    if (
      latest &&
      latest.party_size === input.partySize &&
      new Date(latest.start_at).getTime() === input.startAt.getTime()
    ) {
      return { ids: [], durationMinutes: Number(latest.value) };
    }
    const cached = await this.cached(trx, locationId, now);
    const prediction = predictReservation(cached.baselines, {
      reservationId: input.reservationId,
      partySize: input.partySize,
      serviceId: cached.setup
        ? (serviceOf(cached.setup, { businessDate: input.businessDate, localDate: input.date, localTime: input.time })
            ?.id ?? null)
        : null,
      plannedMinutes: input.plannedMinutes,
    });
    const horizon = Math.max(0, Math.round((input.startAt.getTime() - now.getTime()) / 60_000));
    const base = {
      organisation_id: scope.organisationId,
      location_id: locationId,
      subject_type: 'reservation',
      subject_id: input.reservationId,
      party_size: input.partySize,
      start_at: input.startAt,
      horizon_minutes: horizon,
      model_version: MODEL_VERSION,
      created_at: now,
    };
    const values = [
      {
        ...base,
        kind: 'duration',
        value: String(prediction.duration.minutes),
        samples: prediction.duration.samples,
        source: prediction.duration.source,
      },
    ];
    for (const [kind, p, samples] of [
      ['no_show', prediction.noShow, cached.baselines.noShow.settled],
      ['cancellation', prediction.cancellation, cached.baselines.cancellation.booked],
    ] as const) {
      if (p.probability !== null)
        values.push({ ...base, kind, value: String(p.probability), samples, source: p.source });
    }
    const rows = await trx.insertInto('prediction').values(values).returning('id').execute();
    return { ids: rows.map((row) => row.id), durationMinutes: prediction.duration.minutes };
  }

  /** Fills the cache outside the booking transaction, so a booking seldom reads history under its lock. */
  async warm(scope: TenantContext): Promise<void> {
    try {
      await this.inScope(scope, (trx) => this.cached(trx, locationOf(scope), this.clock.now()).then(() => undefined));
    } catch (error) {
      this.logger.warn(`prediction baselines unavailable: ${(error as Error).name}`);
    }
  }

  private async cached(trx: Transaction<DB>, locationId: string, now: Date): Promise<Computed> {
    const hit = this.cache.get(locationId);
    if (hit && hit.expires > now.getTime()) return hit;
    // A savepoint: a failed history read must not abort the booking's transaction.
    await sql`SAVEPOINT prediction_baselines`.execute(trx);
    try {
      const location = await trx
        .selectFrom('location')
        .select('timezone')
        .where('id', '=', locationId)
        .executeTakeFirstOrThrow();
      const computed = await this.compute(trx, locationId, localDateAt(now, location.timezone), now);
      await sql`RELEASE SAVEPOINT prediction_baselines`.execute(trx);
      const entry = { ...computed, expires: now.getTime() + CACHE_MS };
      this.cache.set(locationId, entry);
      return entry;
    } catch (error) {
      await sql`ROLLBACK TO SAVEPOINT prediction_baselines`.execute(trx);
      this.logger.warn(`prediction baselines unavailable: ${(error as Error).name}`);
      return { baselines: emptyBaselines(localDateAt(now, 'UTC')), setup: null };
    }
  }

  private async compute(
    trx: Transaction<DB>,
    locationId: string,
    today: string,
    now: Date,
  ): Promise<Computed & { setup: LocationSetup }> {
    const window = historyWindow(today);
    const [rows, setup] = await Promise.all([
      this.reporting.rows(trx, [locationId], window),
      this.reporting.setup(trx, locationId, window),
    ]);
    return { baselines: buildBaselines(rows.get(locationId) ?? [], setup, today, now), setup };
  }

  private async liveOf(trx: Transaction<DB>, locationId: string, date: string) {
    const { rows } = await sql<{
      id: string;
      party_size: number;
      duration_min: number;
      local_date: string;
      local_time: string;
    }>`
      SELECT r.id, r.party_size, r.duration_min,
             to_char(r.start_at AT TIME ZONE r.time_zone, 'YYYY-MM-DD') AS local_date,
             to_char(r.start_at AT TIME ZONE r.time_zone, 'HH24:MI') AS local_time
        FROM reservation r
       WHERE r.location_id = ${locationId} AND r.business_date = ${date}::date
         AND r.booking_status IN ('confirmed', 'request')
       ORDER BY r.start_at, r.id`.execute(trx);
    return rows;
  }
}

function locationOf(scope: TenantContext): string {
  if (!scope.locationId) throw new Error('predictions need a location scope');
  return scope.locationId;
}
