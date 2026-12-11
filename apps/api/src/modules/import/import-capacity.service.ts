import { Inject, Injectable } from '@nestjs/common';
import type { ImportOverbooking, ImportOverbookingService as OverbookedService } from '@guestit/contracts';
import { addDays, boundaryInstant, toLocal } from '@guestit/backend';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { TenantContext } from '../../database/tenant-context';
import { loadCapacitySettings, loadLiveBookings, toRuleSettings } from '../capacity/capacity-records';
import { serviceLimit } from '../constraints/capacity-rules';
import { loadWorldRange } from '../constraints/constraints.service';
import { serviceAt, serviceKey } from '../services/service-rules';
import { ScopedRepository } from '../tenancy/scoped-repository';

const LIMIT = 200;
/** Live as in the capacity rules (decision B14): imported cancellations, no-shows and history do not count. */
const LIVE = new Set(['confirmed', 'request']);

interface PlannedReservation {
  action: string;
  at: string | null;
  history: boolean;
  status: string | null;
  partySize: number | null;
}

/**
 * Capacity overbooking in the import preview (FEAT-025; DR-164 d). DR-103
 * stays: imported reservations are existing commitments and bypass capacity
 * and pacing — nothing here refuses or changes them. Before the commit the
 * person sees which services the import's new reservations would take over
 * their guest limit, with the same service classification and limit rule as
 * every booking (`serviceAt`, `serviceLimit`, `loadLiveBookings`).
 */
@Injectable()
export class ImportCapacityService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    super(database);
  }

  overbooking(scope: TenantContext, id: string): Promise<ImportOverbooking> {
    const locationId = scope.locationId!;
    return this.inScope(scope, async (trx) => {
      const job = await trx
        .selectFrom('import_job')
        .select(['status', 'dry_run'])
        .where('organisation_id', '=', scope.organisationId)
        .where('location_id', '=', locationId)
        .where('id', '=', id)
        .executeTakeFirst();
      if (!job) throw ApiError.notFound();
      if (job.status !== 'validated' || job.dry_run === 0) {
        throw ApiError.conflict('IMPORT_STATUS', 'The overbooking is shown after a dry run, before the commit.');
      }
      const records = await trx
        .selectFrom('import_record')
        .select(['plan_json'])
        .where('import_job_id', '=', id)
        .where('run', '=', job.dry_run)
        .where('reservation_action', 'in', ['create', 'create_without_table'])
        .execute();
      const planned = records.flatMap((record) => {
        const reservation = (record.plan_json as { reservation?: PlannedReservation }).reservation;
        if (!reservation || reservation.history || !reservation.at || !reservation.partySize) return [];
        if (reservation.status !== null && !LIVE.has(reservation.status)) return [];
        return [{ at: new Date(reservation.at), partySize: reservation.partySize }];
      });
      const empty = {
        run: job.dry_run,
        servicesChecked: 0,
        services: [],
        overbookedServices: 0,
        guestsInOverbookedServices: 0,
        unlimited: 0,
      };
      if (planned.length === 0) return empty;

      const zone = await trx
        .selectFrom('location')
        .select('timezone')
        .where('id', '=', locationId)
        .executeTakeFirstOrThrow();
      const local = planned.map((p) => ({ ...p, ...toLocal(p.at, zone.timezone) }));
      const dates = local.map((p) => p.date).sort();
      const first = addDays(dates[0]!, -1);
      const last = dates.at(-1)!;
      const loaded = await loadWorldRange(trx, scope, first, last, []);
      const { services, exceptions } = loaded.world;
      const settings = toRuleSettings(await loadCapacitySettings(trx, locationId));

      // The import's guests per service.
      const perService = new Map<
        string,
        { businessDate: string; serviceId: string; name: string; limit: number; imported: number }
      >();
      let unlimited = 0;
      for (const p of local) {
        const classification = serviceAt(p.date, p.time, services, exceptions);
        const limit = classification ? serviceLimit(classification.day.service, settings) : null;
        if (!classification || limit === null) {
          unlimited += 1;
          continue;
        }
        const key = serviceKey(classification.day);
        const entry = perService.get(key) ?? {
          businessDate: classification.businessDate,
          serviceId: classification.day.service.id,
          name: classification.day.service.name,
          limit,
          imported: 0,
        };
        entry.imported += p.partySize;
        perService.set(key, entry);
      }
      if (perService.size === 0) return { ...empty, unlimited };

      const live = await loadLiveBookings(
        trx,
        locationId,
        loaded.timeZone,
        services,
        exceptions,
        {
          from: boundaryInstant(addDays(first, -1), '00:00', loaded.timeZone),
          to: boundaryInstant(addDays(last, 2), '00:00', loaded.timeZone),
        },
        this.clock.now(),
      );
      const existing = new Map<string, number>();
      for (const booking of live.bookings) {
        if (booking.serviceKey)
          existing.set(booking.serviceKey, (existing.get(booking.serviceKey) ?? 0) + booking.partySize);
      }

      const over: OverbookedService[] = [];
      for (const [key, entry] of perService) {
        const already = existing.get(key) ?? 0;
        const excess = already + entry.imported - entry.limit;
        if (excess > 0) {
          over.push({
            businessDate: entry.businessDate,
            serviceId: entry.serviceId,
            serviceName: entry.name,
            limit: entry.limit,
            existing: already,
            imported: entry.imported,
            over: excess,
          });
        }
      }
      over.sort((a, b) => b.over - a.over || a.businessDate.localeCompare(b.businessDate));
      return {
        run: job.dry_run,
        servicesChecked: perService.size,
        services: over.slice(0, LIMIT),
        overbookedServices: over.length,
        guestsInOverbookedServices: over.reduce((sum, s) => sum + s.imported, 0),
        unlimited,
      };
    });
  }
}
