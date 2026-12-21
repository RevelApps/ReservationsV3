import { Inject, Injectable } from '@nestjs/common';
import type {
  CreateReservationTypeRequest,
  ReservationTypeAvailability,
  ReservationType,
  ReservationTypeCounts,
  ReservationTypeCountsQuery,
  UpdateReservationTypeRequest,
} from '@guestit/contracts';
import { sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { cleanTranslations } from '../../common/translations';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { type AuditActor, AuditWriter } from '../audit/audit-writer';
import { ScopedRepository } from '../tenancy/scoped-repository';
import { typeAvailabilities } from './reservation-type-records';

/**
 * A location's reservation types (block B29; RES-015; FEAT-003; register
 * DR-78): what the guest comes for, with a colour only the team sees. Every
 * change is version-checked where it updates and audited. A type a
 * reservation carries is never deleted (409 RESERVATION_TYPE_IN_USE; the
 * foreign key is the second lock): it is switched off and stays on its
 * reservations (DR-78 c). Since FEAT-020 (register DR-139) a type may limit
 * its zones, weekdays and arrival times; saving them raises the type's version
 * (the availability cache follows it) and never touches a reservation
 * (PRODUCT-DECISIONS § 6). It still has no effect on duration or capacity.
 */
@Injectable()
export class ReservationTypesService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    super(database);
  }

  list(scope: TenantContext): Promise<ReservationType[]> {
    return this.inScope(scope, async (trx) => {
      await this.checkLocation(trx, scope);
      return this.types(trx, locationOf(scope));
    });
  }

  create(scope: TenantContext, body: CreateReservationTypeRequest, actor: AuditActor): Promise<ReservationType> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      await this.checkLocation(trx, scope);
      await this.lockList(trx, location);
      await this.uniqueName(trx, location, body.name, null);
      const last = await trx
        .selectFrom('reservation_type')
        .select(sql<number>`coalesce(max(position), -1)::int`.as('p'))
        .where('location_id', '=', location)
        .executeTakeFirstOrThrow();
      const row = await trx
        .insertInto('reservation_type')
        .values({
          organisation_id: scope.organisationId,
          location_id: location,
          ...columns(body),
          position: last.p + 1,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      if (body.availability) await this.saveAvailability(trx, scope, row.id, body.availability);
      const created = await this.type(trx, location, row.id);
      await this.write(trx, scope, actor, 'reservationtype.create', row.id, null, created);
      return created;
    });
  }

  update(
    scope: TenantContext,
    id: string,
    body: UpdateReservationTypeRequest,
    actor: AuditActor,
  ): Promise<ReservationType> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      await this.lockList(trx, location);
      const before = await this.type(trx, location, id);
      if (before.version !== body.version) throw stale();
      await this.uniqueName(trx, location, body.name, id);
      await trx
        .updateTable('reservation_type')
        .set((eb) => ({ ...columns(body), version: eb('version', '+', 1) }))
        .where('location_id', '=', location)
        .where('id', '=', id)
        .execute();
      if (body.availability) await this.saveAvailability(trx, scope, id, body.availability);
      const after = await this.type(trx, location, id);
      await this.write(trx, scope, actor, 'reservationtype.update', id, before, after);
      return after;
    });
  }

  delete(scope: TenantContext, id: string, actor: AuditActor): Promise<void> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      await this.lockList(trx, location);
      const before = await this.type(trx, location, id);
      if (before.usage > 0) {
        throw ApiError.conflict('RESERVATION_TYPE_IN_USE', 'A reservation carries this type; switch it off instead.');
      }
      await trx.deleteFrom('reservation_type').where('location_id', '=', location).where('id', '=', id).execute();
      await this.write(trx, scope, actor, 'reservationtype.delete', id, before, null);
    });
  }

  /** Every type of the location in a new order; the list must name each type exactly once. */
  reorder(scope: TenantContext, ids: string[], actor: AuditActor): Promise<ReservationType[]> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      await this.checkLocation(trx, scope);
      await this.lockList(trx, location);
      const before = await this.types(trx, location);
      const known = new Set(before.map((t) => t.id));
      if (ids.length !== known.size || new Set(ids).size !== ids.length || ids.some((id) => !known.has(id))) {
        throw ApiError.validation([{ field: 'ids', code: 'every_type_once' }]);
      }
      for (const [position, id] of ids.entries()) {
        await trx
          .updateTable('reservation_type')
          .set((eb) => ({ position, version: eb('version', '+', 1) }))
          .where('location_id', '=', location)
          .where('id', '=', id)
          .execute();
      }
      const after = await this.types(trx, location);
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          locationId: location,
          ...actor,
          action: 'reservationtype.reorder',
          entityType: 'location',
          entityId: location,
          before: { order: before.map((t) => t.id) },
          after: { order: ids },
        },
        this.clock.now(),
      );
      return after;
    });
  }

  /**
   * Bookings per type over business dates `from`–`to` (FEAT-003 P6; DR-78 a):
   * every type of the location in its order, then the bookings without a
   * type; cancelled bookings are left out.
   */
  counts(scope: TenantContext, query: ReservationTypeCountsQuery): Promise<ReservationTypeCounts> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      await this.checkLocation(trx, scope);
      const rows = await trx
        .selectFrom('reservation')
        .select(['reservation_type_id', sql<number>`count(*)::int`.as('n')])
        .where('location_id', '=', location)
        .where('business_date', '>=', query.from as never)
        .where('business_date', '<=', query.to as never)
        .where('booking_status', '!=', 'cancelled')
        .groupBy('reservation_type_id')
        .execute();
      const counted = new Map(rows.map((row) => [row.reservation_type_id, row.n]));
      const types = await this.types(trx, location);
      return {
        from: query.from,
        to: query.to,
        total: rows.reduce((sum, row) => sum + row.n, 0),
        items: [
          ...types.map((t) => ({
            reservationTypeId: t.id,
            name: t.name,
            colour: t.colour,
            active: t.active,
            count: counted.get(t.id) ?? 0,
          })),
          { reservationTypeId: null, name: null, colour: null, active: true, count: counted.get(null) ?? 0 },
        ],
      };
    });
  }

  // --------------------------------------------------------------- helpers

  /** The location must be in the caller's organisation (404 otherwise). */
  private async checkLocation(trx: Transaction<DB>, scope: TenantContext): Promise<void> {
    const row = await trx
      .selectFrom('location')
      .select('id')
      .where(this.organisationFilter('location', scope))
      .where('id', '=', locationOf(scope))
      .executeTakeFirst();
    if (!row) throw ApiError.notFound();
  }

  /** Serialises changes to one location's list (unique names, positions). */
  private async lockList(trx: Transaction<DB>, location: string): Promise<void> {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`catalogue:reservation_type:${location}`}))`.execute(trx);
  }

  /**
   * FEAT-020: replaces the type's zones and days. Every zone must be one of
   * the location's (422 `availability.zoneIds` `unknown`; another location's
   * zone is unknown here too). Reservations are never read or changed.
   */
  private async saveAvailability(
    trx: Transaction<DB>,
    scope: TenantContext,
    id: string,
    availability: ReservationTypeAvailability,
  ): Promise<void> {
    // DR-191 (K): the period lives on the type; left out = unchanged.
    if (availability.validFrom !== undefined || availability.validUntil !== undefined) {
      // Review round 2: a side left out keeps the stored one, so the pair is checked as it will be stored — the
      // same 422 as the contract's check, never the database's CHECK (a 500).
      const stored = (await typeAvailabilities(trx, locationOf(scope), [id])).get(id);
      const from = availability.validFrom !== undefined ? availability.validFrom : (stored?.validFrom ?? null);
      const until = availability.validUntil !== undefined ? availability.validUntil : (stored?.validUntil ?? null);
      if (from && until && from > until) {
        throw ApiError.validation([{ field: 'availability.validUntil', code: 'custom' }]);
      }
      await trx
        .updateTable('reservation_type')
        .set({
          ...(availability.validFrom !== undefined ? { valid_from: availability.validFrom } : {}),
          ...(availability.validUntil !== undefined ? { valid_until: availability.validUntil } : {}),
        })
        .where('location_id', '=', locationOf(scope))
        .where('id', '=', id)
        .execute();
    }
    const location = locationOf(scope);
    if (availability.zoneIds.length > 0) {
      const known = await trx
        .selectFrom('zone')
        .select('id')
        .where('location_id', '=', location)
        .where('id', 'in', availability.zoneIds)
        .execute();
      if (known.length !== availability.zoneIds.length) {
        throw ApiError.validation([{ field: 'availability.zoneIds', code: 'unknown' }]);
      }
    }
    await trx
      .deleteFrom('reservation_type_zone')
      .where('location_id', '=', location)
      .where('reservation_type_id', '=', id)
      .execute();
    await trx
      .deleteFrom('reservation_type_day')
      .where('location_id', '=', location)
      .where('reservation_type_id', '=', id)
      .execute();
    const own = { organisation_id: scope.organisationId, location_id: location, reservation_type_id: id };
    if (availability.zoneIds.length > 0) {
      await trx
        .insertInto('reservation_type_zone')
        .values(availability.zoneIds.map((zoneId) => ({ ...own, zone_id: zoneId })))
        .execute();
    }
    if (availability.days.length > 0) {
      await trx
        .insertInto('reservation_type_day')
        .values(
          availability.days.map((day) => ({
            ...own,
            weekday: day.weekday,
            arrival_from: day.from,
            arrival_until: day.until,
          })),
        )
        .execute();
    }
  }

  private async types(trx: Transaction<DB>, location: string): Promise<ReservationType[]> {
    const rows = await trx
      .selectFrom('reservation_type as t')
      .selectAll('t')
      .select((eb) =>
        eb
          .selectFrom('reservation as r')
          .select(sql<number>`count(*)::int`.as('n'))
          .whereRef('r.reservation_type_id', '=', 't.id')
          .where('r.location_id', '=', location)
          .as('usage'),
      )
      .where('t.location_id', '=', location)
      .orderBy('t.position')
      .orderBy('t.id')
      .execute();
    const rules = await typeAvailabilities(trx, location);
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      colour: row.colour,
      active: row.active,
      translations: (row.translations ?? {}) as ReservationType['translations'],
      availability: {
        zoneIds: rules.get(row.id)?.zoneIds ?? [],
        days: rules.get(row.id)?.days ?? [],
        validFrom: rules.get(row.id)?.validFrom ?? null,
        validUntil: rules.get(row.id)?.validUntil ?? null,
      },
      visibility: row.visibility as ReservationType['visibility'],
      durationMinutes: row.duration_minutes ?? null,
      position: row.position,
      usage: row.usage ?? 0,
      version: row.version,
    }));
  }

  private async type(trx: Transaction<DB>, location: string, id: string): Promise<ReservationType> {
    const found = (await this.types(trx, location)).find((t) => t.id === id);
    if (!found) throw ApiError.notFound();
    return found;
  }

  private async uniqueName(trx: Transaction<DB>, location: string, name: string, except: string | null) {
    let query = trx
      .selectFrom('reservation_type')
      .select('id')
      .where('location_id', '=', location)
      .where(sql<boolean>`lower(name) = lower(${name})`);
    if (except) query = query.where('id', '!=', except);
    if (await query.executeTakeFirst()) throw ApiError.validation([{ field: 'name', code: 'taken' }]);
  }

  private async write(
    trx: Transaction<DB>,
    scope: TenantContext,
    actor: AuditActor,
    action: string,
    entityId: string,
    before: unknown,
    after: unknown,
  ): Promise<void> {
    await this.audit.tenant(
      trx,
      {
        organisationId: scope.organisationId,
        locationId: locationOf(scope),
        ...actor,
        action,
        entityType: 'reservation_type',
        entityId,
        before: (before ?? null) as never,
        after: (after ?? null) as never,
      },
      this.clock.now(),
    );
  }
}

function columns(body: CreateReservationTypeRequest) {
  return {
    name: body.name,
    colour: body.colour.toUpperCase(),
    active: body.active,
    // DR-191 (K): left out = the column default (`public`) on create, unchanged on a save.
    visibility: body.visibility,
    // Left out: unchanged (Kysely skips undefined); a new type then starts with none.
    translations: body.translations === undefined ? undefined : JSON.stringify(cleanTranslations(body.translations)),
    // ZC item 8: left out = unchanged; null = the usual stay rule.
    duration_minutes: body.durationMinutes,
  };
}

function stale(): ApiError {
  return ApiError.conflict('STALE_VERSION', 'The reservation type was changed by someone else; reload and try again.');
}

function locationOf(scope: TenantContext): string {
  if (!scope.locationId) throw new Error('route without :locationId');
  return scope.locationId;
}
