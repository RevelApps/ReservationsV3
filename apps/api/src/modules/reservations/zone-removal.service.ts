import { Inject, Injectable } from '@nestjs/common';
import type { ZoneRemovalImpact, ZoneRemovalResult, ZoneRemovalUndoResult } from '@guestit/contracts';
import { sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { type AuditActor, AuditWriter } from '../audit/audit-writer';
import { typeRuleOf } from '../reservation-types/reservation-type-records';
import { ScopedRepository } from '../tenancy/scoped-repository';
import { loadReservation } from './reservation-records';
import { ReservationsService } from './reservations.service';

/**
 * How long a zone removal can be undone, in minutes (register DR-140: open;
 * a setting with a default of 15 meanwhile). `ZONE_REMOVAL_UNDO_MINUTES`
 * changes it for the whole installation, 1 to 1440.
 */
export function undoMinutes(): number {
  const value = Number(process.env.ZONE_REMOVAL_UNDO_MINUTES ?? 15);
  return Number.isInteger(value) && value >= 1 && value <= 1440 ? value : 15;
}

const MINUTE = 60_000;

interface Moved {
  id: string;
  before: { seatId: string | null; zoneId: string; locked: boolean };
  after: { seatId: string | null; zoneId: string };
  /** The reservation's version after the relocation: a later change means the undo leaves it alone. */
  version: number;
}

interface Snapshot {
  tables: string[];
  combinations: string[];
  reservations: Moved[];
}

/**
 * Removing a zone with relocation, and its undo (FEAT-013 items 3–7; register
 * DR-137, DR-140, DR-153). Removing is an explicit staff action — the one
 * exception to "configuration never moves a reservation" (PRODUCT-DECISIONS
 * § 6). In one transaction (AC-5): the zone, its tables and its combinations
 * are archived, never deleted, so history and reports keep the zone's name;
 * every upcoming reservation in the zone is relocated through
 * `ReservationsService.relocate` (the engine and the one assignment write
 * path); nothing is cancelled (AC-2). The undo restores the zone, its tables
 * and combinations, and puts each relocated reservation back on its own
 * table when that table is still free and the reservation was not changed
 * since; the rest stays where it is and is counted (DR-140).
 */
@Injectable()
export class ZoneRemovalService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(ReservationsService) private readonly reservations: ReservationsService,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    super(database);
  }

  impact(scope: TenantContext, zoneId: string): Promise<ZoneRemovalImpact> {
    return this.inScope(scope, async (trx) => {
      const location = locationOf(scope);
      const zone = await this.zone(trx, location, zoneId, false);
      if (zone.archived_at !== null) throw ApiError.notFound();
      const [tables, combinations, upcoming, others] = await Promise.all([
        this.liveIds(trx, 'floor_table', location, zoneId),
        this.liveIds(trx, 'table_combination', location, zoneId),
        this.upcoming(trx, location, zoneId, false),
        this.otherLiveZones(trx, location, zoneId),
      ]);
      return {
        zoneId,
        tables: tables.length,
        combinations: combinations.length,
        reservations: upcoming.length,
        lastZone: others.length === 0,
        undoMinutes: undoMinutes(),
      };
    });
  }

  remove(scope: TenantContext, zoneId: string, version: number, actor: AuditActor): Promise<ZoneRemovalResult> {
    return this.inScope(scope, async (trx) => {
      const location = locationOf(scope);
      const now = this.clock.now();
      const zone = await this.zone(trx, location, zoneId, true);
      if (zone.archived_at !== null) throw ApiError.notFound();
      if (zone.version !== version) throw stale();
      const others = await this.otherLiveZones(trx, location, zoneId);
      if (others.length === 0) {
        throw ApiError.conflict('LAST_ZONE', 'A location keeps at least one zone.');
      }
      const tables = await this.liveIds(trx, 'floor_table', location, zoneId);
      const combinations = await this.liveIds(trx, 'table_combination', location, zoneId);
      const upcoming = await this.upcoming(trx, location, zoneId, true);

      await trx
        .updateTable('zone')
        .set((eb) => ({ archived_at: now, version: eb('version', '+', 1) }))
        .where('location_id', '=', location)
        .where('id', '=', zoneId)
        .execute();
      if (tables.length > 0) {
        await trx
          .updateTable('floor_table')
          .set((eb) => ({ archived_at: now, version: eb('version', '+', 1) }))
          .where('location_id', '=', location)
          .where('id', 'in', tables)
          .execute();
      }
      if (combinations.length > 0) {
        await trx
          .updateTable('table_combination')
          .set((eb) => ({ archived_at: now, version: eb('version', '+', 1) }))
          .where('location_id', '=', location)
          .where('id', 'in', combinations)
          .execute();
      }

      const moved: Moved[] = [];
      for (const row of upcoming) {
        const before = (await loadReservation(trx, location, row.id))!;
        const rule = await typeRuleOf(trx, location, before.reservationTypeId);
        // "To assign" waits in the first remaining zone the type allows, in the location's order.
        const fallback =
          others.find((z) => !rule || rule.zoneIds.length === 0 || rule.zoneIds.includes(z.id)) ?? others[0]!;
        const after = await this.reservations.relocate(
          trx,
          scope,
          row.id,
          { fallbackZoneId: fallback.id, autoSeat: before.seatId !== null && before.bookingStatus === 'confirmed' },
          actor,
          'zone_removed',
        );
        const { version: next } = await trx
          .selectFrom('reservation')
          .select('version')
          .where('location_id', '=', location)
          .where('id', '=', row.id)
          .executeTakeFirstOrThrow();
        moved.push({
          id: row.id,
          before: { seatId: before.seatId, zoneId: before.zoneId, locked: before.assignment?.locked ?? false },
          after: after!,
          version: next,
        });
      }

      const snapshot: Snapshot = { tables, combinations, reservations: moved };
      const undoUntil = new Date(now.getTime() + undoMinutes() * MINUTE);
      const removal = await trx
        .insertInto('zone_removal')
        .values({
          organisation_id: scope.organisationId,
          location_id: location,
          zone_id: zoneId,
          snapshot: JSON.stringify(snapshot),
          removed_by: actor.actorId,
          removed_at: now,
          undo_until: undoUntil,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      const result = {
        moved: moved.filter((m) => m.after.seatId !== null).length,
        toAssign: moved.filter((m) => m.after.seatId === null).length,
      };
      await this.record(
        trx,
        scope,
        actor,
        'floor.zone_removed',
        zoneId,
        { name: zone.name, tables: tables.length, combinations: combinations.length },
        {
          removalId: removal.id,
          ...result,
        },
      );
      return { removalId: removal.id, zoneId, ...result, undoUntil: undoUntil.toISOString() };
    });
  }

  undo(scope: TenantContext, removalId: string, actor: AuditActor): Promise<ZoneRemovalUndoResult> {
    return this.inScope(scope, async (trx) => {
      const location = locationOf(scope);
      const now = this.clock.now();
      const removal = await trx
        .selectFrom('zone_removal')
        .selectAll()
        .where('location_id', '=', location)
        .where('id', '=', removalId)
        .forUpdate()
        .executeTakeFirst();
      if (!removal) throw ApiError.notFound();
      if (removal.undone_at !== null) throw ApiError.conflict('ALREADY_UNDONE', 'This removal was undone already.');
      if (removal.undo_until.getTime() <= now.getTime()) {
        throw ApiError.conflict('UNDO_EXPIRED', 'The time to undo this removal has passed.');
      }
      const snapshot = removal.snapshot as unknown as Snapshot;
      await trx
        .updateTable('zone')
        .set((eb) => ({ archived_at: null, version: eb('version', '+', 1) }))
        .where('location_id', '=', location)
        .where('id', '=', removal.zone_id)
        .execute();
      for (const table of ['floor_table', 'table_combination'] as const) {
        const ids = table === 'floor_table' ? snapshot.tables : snapshot.combinations;
        if (ids.length === 0) continue;
        await trx
          .updateTable(table)
          .set((eb) => ({ archived_at: null, version: eb('version', '+', 1) }))
          .where('location_id', '=', location)
          .where('id', 'in', ids)
          .where('archived_at', 'is not', null)
          .execute();
      }

      let restored = 0;
      let notRestored = 0;
      for (const moved of snapshot.reservations) {
        const current = await loadReservation(trx, location, moved.id);
        const untouched =
          current !== null &&
          current.version === moved.version &&
          current.visitStatus === 'expected' &&
          (current.bookingStatus === 'confirmed' || current.bookingStatus === 'request');
        if (!untouched) {
          notRestored += 1;
          continue;
        }
        await sql`SELECT id FROM reservation WHERE id = ${moved.id} FOR UPDATE`.execute(trx);
        const back = await this.reservations.relocate(
          trx,
          scope,
          moved.id,
          moved.before.seatId
            ? { seatId: moved.before.seatId, zoneId: moved.before.zoneId }
            : { fallbackZoneId: moved.before.zoneId, autoSeat: false },
          actor,
          'zone_restored',
          moved.before.locked,
        );
        if (!back) {
          notRestored += 1;
          continue;
        }
        restored += 1;
      }
      await trx
        .updateTable('zone_removal')
        .set({ undone_at: now, undone_by: actor.actorId })
        .where('id', '=', removal.id)
        .execute();
      await this.record(
        trx,
        scope,
        actor,
        'floor.zone_restored',
        removal.zone_id,
        { removalId: removal.id },
        {
          restored,
          notRestored,
        },
      );
      return { zoneId: removal.zone_id, restored, notRestored };
    });
  }

  // --------------------------------------------------------------- helpers

  private async zone(trx: Transaction<DB>, location: string, zoneId: string, forUpdate: boolean) {
    const row = await trx
      .selectFrom('zone')
      .select(['id', 'name', 'version', 'archived_at'])
      .where('location_id', '=', location)
      .where('id', '=', zoneId)
      .$if(forUpdate, (qb) => qb.forUpdate())
      .executeTakeFirst();
    if (!row) throw ApiError.notFound();
    return row;
  }

  /** The other live zones of the location, in their order. */
  private otherLiveZones(trx: Transaction<DB>, location: string, zoneId: string) {
    return trx
      .selectFrom('zone')
      .select(['id'])
      .where('location_id', '=', location)
      .where('id', '!=', zoneId)
      .where('archived_at', 'is', null)
      .orderBy('sort_order')
      .orderBy('id')
      .execute();
  }

  private async liveIds(
    trx: Transaction<DB>,
    table: 'floor_table' | 'table_combination',
    location: string,
    zoneId: string,
  ): Promise<string[]> {
    const rows = await trx
      .selectFrom(table)
      .select('id')
      .where('location_id', '=', location)
      .where('zone_id', '=', zoneId)
      .where('archived_at', 'is', null)
      .orderBy('id')
      .execute();
    return rows.map((row) => row.id);
  }

  /**
   * The reservations a removal relocates: confirmed or requested, not yet
   * arrived, and not over (the stay ends after now), in arrival order. A
   * guest who arrived or sits keeps the zone; so does the past (item 6).
   */
  private upcoming(trx: Transaction<DB>, location: string, zoneId: string, forUpdate: boolean) {
    return trx
      .selectFrom('reservation')
      .select('id')
      .where('location_id', '=', location)
      .where('zone_id', '=', zoneId)
      .where('booking_status', 'in', ['confirmed', 'request'])
      .where('visit_status', '=', 'expected')
      .where(sql<boolean>`start_at + make_interval(mins => duration_min) > ${this.clock.now()}`)
      .orderBy('start_at')
      .orderBy('id')
      .$if(forUpdate, (qb) => qb.forUpdate())
      .execute();
  }

  private record(
    trx: Transaction<DB>,
    scope: TenantContext,
    actor: AuditActor,
    action: string,
    zoneId: string,
    before: Record<string, unknown>,
    after: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.tenant(
      trx,
      {
        organisationId: scope.organisationId,
        locationId: locationOf(scope),
        ...actor,
        action,
        entityType: 'zone',
        entityId: zoneId,
        before,
        after,
      },
      this.clock.now(),
    );
  }
}

function stale(): ApiError {
  return ApiError.conflict('STALE_VERSION', 'The zone was changed by someone else; reload and try again.');
}

function locationOf(scope: TenantContext): string {
  if (!scope.locationId) throw new Error('route without :locationId');
  return scope.locationId;
}
