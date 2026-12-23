import { Inject, Injectable } from '@nestjs/common';
import type {
  AvailabilityMonthQuery,
  AvailabilityQuery,
  DayAvailability,
  MonthAvailability,
  WithheldReason,
} from '@guestit/contracts';
import { addDays, localDateAt } from '@guestit/backend';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { TenantContext } from '../../database/tenant-context';
import { horizonEnd } from '../services/booking-window';
import { ScopedRepository } from '../tenancy/scoped-repository';
import { AvailabilityCache } from './availability-cache';
import { availabilityFingerprint, loadAvailabilityInput } from './availability-records';
import { dayStatus, daySlots, partyRoute, withheldTimes, worldAround } from './availability-rules';

/**
 * The availability service (block B14; CAP-006; decision T11; register DR-65).
 * Read-only: computes the bookable times of a date and the day status of a
 * month from the same world and the same constraint engine the write path
 * uses. INDICATIVE — it takes no lock and may answer from its cache while the
 * location's fingerprint is unchanged; booking re-checks everything under the
 * capacity lock. Staff routes in this block; the public booking pages call
 * the same service (blocks B15, B37). No guest data is read into a response.
 */
@Injectable()
export class AvailabilityService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AvailabilityCache) private readonly cache: AvailabilityCache,
  ) {
    super(database);
  }

  /** The bookable times of one calendar date. */
  day(scope: TenantContext, query: AvailabilityQuery): Promise<DayAvailability> {
    const locationId = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const now = this.clock.now();
      const fingerprint = await availabilityFingerprint(trx, locationId, now);
      const key = cacheKey(locationId, 'day', query.date, query.pax, query.channel, now, query.type);
      const cached = this.cache.get<DayAvailability>(key, fingerprint);
      if (cached) return cached;
      const query2 = { partySize: query.pax, channel: query.channel, type: query.type };
      const input = await loadAvailabilityInput(trx, scope, query.date, query.date, query2, now);
      const around = { ...input, world: worldAround(input.world, query.date, input.timeZone) };
      const slots = daySlots(around, query.date);
      const status = slots.length > 0 ? 'bookable' : dayStatus(around, query.date);
      const result: DayAvailability = {
        locationId,
        date: query.date,
        partySize: query.pax,
        channel: query.channel,
        status,
        partyRoute: partyRoute(input),
        slots,
        indicative: true,
        computedAt: now.toISOString(),
      };
      this.cache.set(key, fingerprint, result);
      return result;
    });
  }

  /**
   * FEAT-039 (DR-199): why the online channel leaves times out on a date, for the booking analysis only. Never
   * cached and never sent to a guest; only called while a location measures.
   */
  withheld(scope: TenantContext, query: AvailabilityQuery): Promise<Partial<Record<WithheldReason, number>>> {
    return this.inScope(scope, async (trx) => {
      const now = this.clock.now();
      const query2 = { partySize: query.pax, channel: query.channel, type: query.type };
      const input = await loadAvailabilityInput(trx, scope, query.date, query.date, query2, now);
      return withheldTimes({ ...input, world: worldAround(input.world, query.date, input.timeZone) }, query.date);
    });
  }

  /** The day status of every date of a month. */
  month(scope: TenantContext, query: AvailabilityMonthQuery): Promise<MonthAvailability> {
    const locationId = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const now = this.clock.now();
      const fingerprint = await availabilityFingerprint(trx, locationId, now);
      const key = cacheKey(locationId, 'month', query.month, query.pax, query.channel, now, query.type);
      const cached = this.cache.get<MonthAvailability>(key, fingerprint);
      if (cached) return cached;
      const dates = datesOf(query.month);
      const query2 = { partySize: query.pax, channel: query.channel, type: query.type };
      const input = await loadAvailabilityInput(trx, scope, dates[0]!, dates.at(-1)!, query2, now);
      const days = dates.map((date) => ({
        date,
        status: dayStatus({ ...input, world: worldAround(input.world, date, input.timeZone) }, date),
      }));
      const result: MonthAvailability = {
        locationId,
        month: query.month,
        partySize: query.pax,
        channel: query.channel,
        partyRoute: partyRoute(input),
        days,
        today: localDateAt(now, input.timeZone),
        horizonEnd: query.channel === 'online' ? horizonEnd(input.settings, now, input.timeZone) : null,
        indicative: true,
        computedAt: now.toISOString(),
      };
      this.cache.set(key, fingerprint, result);
      return result;
    });
  }
}

function locationOf(scope: TenantContext): string {
  if (!scope.locationId) throw new Error('availability needs a location scope');
  return scope.locationId;
}

/** The minute is part of the key: the lead time moves with the clock. FEAT-020: so is the type asked for. */
const cacheKey = (
  locationId: string,
  kind: string,
  when: string,
  pax: number,
  channel: string,
  now: Date,
  type: string | undefined,
) => `${locationId}|${kind}|${when}|${pax}|${channel}|${type ?? '-'}|${Math.floor(now.getTime() / 60_000)}`;

/** Every calendar date of YYYY-MM. */
function datesOf(month: string): string[] {
  const first = `${month}-01`;
  const dates: string[] = [];
  for (let date = first; date.startsWith(month); date = addDays(date, 1)) dates.push(date);
  return dates;
}
