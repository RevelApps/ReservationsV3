import { Inject, Injectable } from '@nestjs/common';
import type { CapacitySettings, UpdateCapacitySettingsRequest } from '@guestit/contracts';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { TenantContext } from '../../database/tenant-context';
import { type AuditActor, AuditWriter } from '../audit/audit-writer';
import { ScopedRepository } from '../tenancy/scoped-repository';
import { loadCapacitySettings, validateCapacitySettings } from './capacity-records';

/**
 * The location's capacity settings (block B12; register DR-60): the limit of
 * services with capacity `inherit`, arrival pacing and windows, the
 * overbooking master switch and the hold length. Versioned and audited.
 * Changing them never moves or cancels a reservation (CLAUDE.md §7); new
 * bookings are checked against the new values.
 */
@Injectable()
export class CapacitySettingsRepository extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    super(database);
  }

  get(scope: TenantContext): Promise<CapacitySettings> {
    return this.inScope(scope, async (trx) => {
      await this.location(trx, scope);
      return loadCapacitySettings(trx, locationOf(scope));
    });
  }

  update(scope: TenantContext, body: UpdateCapacitySettingsRequest, actor: AuditActor): Promise<CapacitySettings> {
    validateCapacitySettings(body);
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      await this.location(trx, scope);
      const current = await trx
        .selectFrom('location_capacity_settings')
        .select('version')
        .where('location_id', '=', location)
        .forUpdate()
        .executeTakeFirst();
      if ((current?.version ?? 0) !== body.version) {
        throw ApiError.conflict(
          'STALE_VERSION',
          'The capacity settings were changed by someone else; reload and try again.',
        );
      }
      const before = await loadCapacitySettings(trx, location);
      const columns = {
        service_cap: body.serviceCap,
        arrival_slot_minutes: body.arrivalSlotMinutes,
        arrival_max_per_slot: body.arrivalMaxPerSlot,
        overbooking_enabled: body.overbookingEnabled,
        hold_minutes: body.holdMinutes,
        // DR-198: left out keeps what is stored, so an older screen never switches it off.
        soft_minimum_extra_seats:
          body.softMinimumExtraSeats === undefined ? before.softMinimumExtraSeats : body.softMinimumExtraSeats,
      };
      if (current) {
        await trx
          .updateTable('location_capacity_settings')
          .set((eb) => ({ ...columns, version: eb('version', '+', 1) }))
          .where('location_id', '=', location)
          .execute();
      } else {
        await trx
          .insertInto('location_capacity_settings')
          .values({ location_id: location, organisation_id: scope.organisationId, ...columns })
          .execute();
      }
      await trx.deleteFrom('arrival_window').where('location_id', '=', location).execute();
      if (body.arrivalWindows.length > 0) {
        await trx
          .insertInto('arrival_window')
          .values(
            body.arrivalWindows.map((window, position) => ({
              organisation_id: scope.organisationId,
              location_id: location,
              weekday: window.weekday,
              start_time: window.from,
              end_time: window.to,
              max_guests: window.maxGuests,
              position,
            })),
          )
          .execute();
      }
      const after = await loadCapacitySettings(trx, location);
      const { locationId: _b, version: _bv, ...beforeFields } = before;
      const { locationId: _a, version: _av, ...afterFields } = after;
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          locationId: location,
          ...actor,
          action: 'capacity.settings_updated',
          entityType: 'location',
          entityId: location,
          before: beforeFields,
          after: afterFields,
        },
        this.clock.now(),
      );
      return after;
    });
  }

  private async location(trx: Parameters<Parameters<ScopedRepository['inScope']>[1]>[0], scope: TenantContext) {
    const row = await trx
      .selectFrom('location')
      .select('id')
      .where(this.organisationFilter('location', scope))
      .where('id', '=', locationOf(scope))
      .executeTakeFirst();
    if (!row) throw ApiError.notFound();
  }
}

function locationOf(scope: TenantContext): string {
  if (!scope.locationId) throw new Error('route without :locationId');
  return scope.locationId;
}
