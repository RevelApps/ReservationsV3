import { Inject, Injectable } from '@nestjs/common';
import type { CreateLocationRequest, Location } from '@guestit/contracts';
import type { Selectable, Transaction } from 'kysely';
import { mapDatabaseError } from '../../common/database-errors';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB, Location as LocationRow } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { ScopedRepository } from './scoped-repository';

export type LocationFields = CreateLocationRequest;

export type UpdateOutcome = { kind: 'updated'; location: Location } | { kind: 'stale' } | { kind: 'not_found' };

/** Locations of one organisation (block B04). Every method runs in the caller's scope. */
@Injectable()
export class LocationRepository extends ScopedRepository {
  constructor(@Inject(DATABASE) database: Database | null) {
    super(database);
  }

  list(scope: TenantContext): Promise<Location[]> {
    return this.inScope(scope, async (trx) => {
      let query = trx.selectFrom('location').selectAll().where(this.organisationFilter('location', scope));
      if (scope.locationId) query = query.where('id', '=', scope.locationId);
      const rows = await query.orderBy('name').orderBy('id').execute();
      return rows.map(toContract);
    });
  }

  find(scope: TenantContext, id: string): Promise<Location | undefined> {
    return this.inScope(scope, async (trx) => {
      const row = await trx
        .selectFrom('location')
        .selectAll()
        .where(this.organisationFilter('location', scope))
        .where('id', '=', id)
        .executeTakeFirst();
      return row ? toContract(row) : undefined;
    });
  }

  create(scope: TenantContext, fields: LocationFields): Promise<Location> {
    return this.inScope(scope, (trx) => this.insert(trx, scope, fields));
  }

  /**
   * Inserts inside a transaction whose tenant context the caller has already
   * set to `scope` (used by the onboarding service, which creates the
   * organisation and its first location in one transaction).
   */
  async insert(trx: Transaction<DB>, scope: TenantContext, fields: LocationFields): Promise<Location> {
    try {
      const row = await trx
        .insertInto('location')
        .values({ organisation_id: scope.organisationId, ...toColumns(fields) })
        .returningAll()
        .executeTakeFirstOrThrow();
      return toContract(row);
    } catch (error) {
      mapDatabaseError(error);
    }
  }

  /** Replaces the editable fields when `version` is still current (optimistic concurrency). */
  update(scope: TenantContext, id: string, fields: LocationFields, version: number): Promise<UpdateOutcome> {
    return this.inScope(scope, async (trx) => {
      let row: Selectable<LocationRow> | undefined;
      try {
        row = await trx
          .updateTable('location')
          .set((eb) => ({ ...toColumns(fields), version: eb('version', '+', 1) }))
          .where(this.organisationFilter('location', scope))
          .where('id', '=', id)
          .where('version', '=', version)
          .returningAll()
          .executeTakeFirst();
      } catch (error) {
        mapDatabaseError(error);
      }
      if (row) return { kind: 'updated', location: toContract(row) };
      const exists = await trx
        .selectFrom('location')
        .select('id')
        .where(this.organisationFilter('location', scope))
        .where('id', '=', id)
        .executeTakeFirst();
      return exists ? { kind: 'stale' } : { kind: 'not_found' };
    });
  }
}

function toColumns(fields: LocationFields) {
  return {
    name: fields.name,
    slug: fields.slug,
    public_slug: fields.publicSlug,
    timezone: fields.timezone,
    address_line: fields.address.line ?? null,
    postal_code: fields.address.postalCode ?? null,
    town: fields.address.town,
    country: fields.address.country,
    phone: fields.phone ?? null,
    email: fields.email ?? null,
  };
}

const iso = (value: Date | string) => new Date(value).toISOString();

function toContract(row: Selectable<LocationRow>): Location {
  return {
    id: row.id,
    organisationId: row.organisation_id,
    name: row.name,
    slug: row.slug,
    publicSlug: row.public_slug,
    timezone: row.timezone,
    address: { line: row.address_line, postalCode: row.postal_code, town: row.town, country: row.country },
    phone: row.phone,
    email: row.email,
    version: row.version,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    archivedAt: row.archived_at ? iso(row.archived_at) : null,
  };
}
