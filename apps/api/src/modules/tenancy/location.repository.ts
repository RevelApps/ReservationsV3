import { Inject, Injectable } from '@nestjs/common';
import {
  type CreateLocationRequest,
  EXTERNALLY_OWNED_LOCATION_FIELDS,
  type Location,
  type OpeningHoursBlock,
} from '@guestit/contracts';
import type { Selectable, Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { mapDatabaseError } from '../../common/database-errors';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB, Location as LocationRow } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { type AuditActor, AuditWriter } from '../audit/audit-writer';
import { openingHoursOf, replaceOpeningHours, sortedHours } from './opening-hours-records';
import { ScopedRepository } from './scoped-repository';

export type LocationFields = CreateLocationRequest;

export type UpdateOutcome = { kind: 'updated'; location: Location } | { kind: 'stale' } | { kind: 'not_found' };

/**
 * Locations of one organisation (block B04). Every method runs in the caller's
 * scope. Every change writes its audit event in the same transaction, so a
 * failed audit write undoes the change (block B07; register DR-35).
 */
@Injectable()
export class LocationRepository extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    super(database);
  }

  list(scope: TenantContext): Promise<Location[]> {
    return this.inScope(scope, async (trx) => {
      let query = trx.selectFrom('location').selectAll().where(this.organisationFilter('location', scope));
      if (scope.locationId) query = query.where('id', '=', scope.locationId);
      const rows = await query.orderBy('name').orderBy('id').execute();
      const ids = rows.map((row) => row.id);
      const owned = await ownedIds(trx, ids);
      const hours = await openingHoursOf(trx, ids);
      return rows.map((row) => toContract(row, owned.has(row.id), hours.get(row.id) ?? []));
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
      if (!row) return undefined;
      const hours = (await openingHoursOf(trx, [row.id])).get(row.id) ?? [];
      return toContract(row, (await ownedIds(trx, [row.id])).has(row.id), hours);
    });
  }

  create(scope: TenantContext, fields: LocationFields, actor: AuditActor): Promise<Location> {
    return this.inScope(scope, async (trx) => {
      const location = await this.insert(trx, scope, fields);
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          locationId: location.id,
          ...actor,
          action: 'location.created',
          entityType: 'location',
          entityId: location.id,
          after: auditFields(location),
        },
        this.clock.now(),
      );
      return location;
    });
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
      const hours = fields.openingHours ?? [];
      await replaceOpeningHours(trx, scope.organisationId, row.id, hours);
      return toContract(row, false, sortedHours(hours));
    } catch (error) {
      mapDatabaseError(error);
    }
  }

  /** Replaces the editable fields when `version` is still current (optimistic concurrency). */
  update(
    scope: TenantContext,
    id: string,
    fields: LocationFields,
    version: number,
    actor: AuditActor,
  ): Promise<UpdateOutcome> {
    return this.inScope(scope, async (trx) => {
      const before = await trx
        .selectFrom('location')
        .selectAll()
        .where(this.organisationFilter('location', scope))
        .where('id', '=', id)
        .where('version', '=', version)
        .forUpdate()
        .executeTakeFirst();
      // While a verified external link exists, the third-party system owns
      // the name, address and phone (block B34; DR-98 b): a change is refused.
      const owned = before ? (await ownedIds(trx, [id])).has(id) : false;
      if (before && owned) {
        const changed = ownedChanges(before, fields);
        if (changed.length > 0) {
          throw new ApiError(
            409,
            'conflict',
            'EXTERNALLY_OWNED',
            'These fields come from the restaurant system and cannot be changed here.',
            changed.map((field) => ({ field, code: 'externally_owned' })),
          );
        }
      }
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
      if (row && before) {
        // DR-191 (2): the opening hours change only when the body names them (the whole week at once).
        const beforeHours = (await openingHoursOf(trx, [id])).get(id) ?? [];
        const hours = fields.openingHours === undefined ? beforeHours : sortedHours(fields.openingHours);
        if (fields.openingHours !== undefined) {
          await replaceOpeningHours(trx, scope.organisationId, id, fields.openingHours);
        }
        const location = toContract(row, owned, hours);
        await this.audit.tenant(
          trx,
          {
            organisationId: scope.organisationId,
            locationId: location.id,
            ...actor,
            action: 'location.updated',
            entityType: 'location',
            entityId: location.id,
            before: auditFields(toContract(before, owned, beforeHours)),
            after: auditFields(location),
          },
          this.clock.now(),
        );
        return { kind: 'updated', location };
      }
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

/** The audited fields of a location (restaurant data, no personal data of guests). */
function auditFields(location: Location): Record<string, unknown> {
  const { id: _id, organisationId: _organisationId, ...fields } = location;
  return fields;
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
    // FEAT-019: left out = unchanged (Kysely skips undefined); the column defaults to Dutch on insert.
    default_language: fields.defaultLanguage,
    // DR-191 (1): left out = unchanged, as above; the column defaults to false on insert.
    hide_phone_in_guest_messages: fields.hidePhoneInGuestMessages,
  };
}

const iso = (value: Date | string) => new Date(value).toISOString();

/** Locations among `ids` with a verified external link (block B34). */
async function ownedIds(trx: Transaction<DB>, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await trx
    .selectFrom('external_restaurant_link')
    .select('location_id')
    .where('location_id', 'in', ids)
    .where('status', '=', 'verified')
    .execute();
  return new Set(rows.map((row) => row.location_id));
}

/** The externally owned fields an update would change (EXTERNALLY_OWNED_LOCATION_FIELDS). */
function ownedChanges(before: Selectable<LocationRow>, fields: LocationFields): string[] {
  const next: Record<(typeof EXTERNALLY_OWNED_LOCATION_FIELDS)[number], string | null> = {
    name: fields.name,
    'address.line': fields.address.line ?? null,
    'address.postalCode': fields.address.postalCode ?? null,
    'address.town': fields.address.town,
    phone: fields.phone ?? null,
  };
  const current: typeof next = {
    name: before.name,
    'address.line': before.address_line,
    'address.postalCode': before.postal_code,
    'address.town': before.town,
    phone: before.phone,
  };
  return EXTERNALLY_OWNED_LOCATION_FIELDS.filter((field) => next[field] !== current[field]);
}

function toContract(
  row: Selectable<LocationRow>,
  externallyOwned: boolean,
  openingHours: OpeningHoursBlock[],
): Location {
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
    defaultLanguage: row.default_language as Location['defaultLanguage'],
    hidePhoneInGuestMessages: row.hide_phone_in_guest_messages,
    openingHours,
    vatNumber: row.vat_number,
    cocNumber: row.coc_number,
    externallyOwned,
    version: row.version,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    archivedAt: row.archived_at ? iso(row.archived_at) : null,
  };
}
