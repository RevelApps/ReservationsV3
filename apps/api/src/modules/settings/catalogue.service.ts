import { Inject, Injectable } from '@nestjs/common';
import type {
  CreateOfferRequest,
  CreatePhaseRequest,
  CreateTagRequest,
  Offer,
  Phase,
  TagDefinition,
  UpdateOfferRequest,
  UpdatePhaseRequest,
  UpdateTagRequest,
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
import { type OfferRow, toOfferRow } from './offer-records';

/**
 * The settings catalogues (block B22a): offers of the organisation or a
 * location (SET-004), the location's phases (SET-006; labels only, DR-73 b)
 * and its attribute catalogues (DR-73 interpretation 1). Every change is
 * version-checked where it updates and audited. Something a reservation
 * uses is never deleted: 409 OFFER_IN_USE, PHASE_IN_USE or TAG_IN_USE —
 * archive or switch it off instead.
 */
@Injectable()
export class CatalogueService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    super(database);
  }

  // ---------------------------------------------------------------- offers

  /** HQ offers (no location), or a location's view: its own and HQ's, each with enabledHere. */
  listOffers(scope: TenantContext): Promise<Offer[]> {
    return this.inScope(scope, async (trx) => {
      await this.checkScope(trx, scope);
      return (await this.listOffersIn(trx, scope)).sort(
        (a, b) => Number(a.archived) - Number(b.archived) || a.name.localeCompare(b.name, 'nl'),
      );
    });
  }

  createOffer(scope: TenantContext, body: CreateOfferRequest, actor: AuditActor): Promise<Offer> {
    return this.inScope(scope, async (trx) => {
      await this.checkScope(trx, scope);
      const row = await trx
        .insertInto('offer')
        .values({ organisation_id: scope.organisationId, location_id: scope.locationId ?? null, ...offerColumns(body) })
        .returning('id')
        .executeTakeFirstOrThrow();
      const offer = await this.offer(trx, scope, row.id);
      await this.write(trx, scope, actor, 'offer.create', 'offer', row.id, null, offer);
      return offer;
    });
  }

  updateOffer(scope: TenantContext, id: string, body: UpdateOfferRequest, actor: AuditActor): Promise<Offer> {
    return this.inScope(scope, async (trx) => {
      const before = await this.ownOffer(trx, scope, id);
      if (before.version !== body.version) throw stale('offer');
      await trx
        .updateTable('offer')
        .set((eb) => ({ ...offerColumns(body), archived: body.archived, version: eb('version', '+', 1) }))
        .where('id', '=', id)
        .execute();
      const after = await this.offer(trx, scope, id);
      await this.write(trx, scope, actor, 'offer.update', 'offer', id, before, after);
      return after;
    });
  }

  deleteOffer(scope: TenantContext, id: string, actor: AuditActor): Promise<void> {
    return this.inScope(scope, async (trx) => {
      const before = await this.ownOffer(trx, scope, id);
      const used = await trx
        .selectFrom('reservation')
        .select(sql<number>`count(*)::int`.as('n'))
        .where('organisation_id', '=', scope.organisationId)
        .where('offer_id', '=', id)
        .executeTakeFirstOrThrow();
      if (used.n > 0) throw inUse('OFFER_IN_USE', 'This offer was booked; archive it instead.');
      await trx.deleteFrom('offer').where('id', '=', id).execute();
      await this.write(trx, scope, actor, 'offer.delete', 'offer', id, before, null);
    });
  }

  /** Switches an HQ offer off for the location, or back on (an explicit override row; DR-73 interpretation 2). */
  setOfferState(scope: TenantContext, id: string, enabled: boolean, actor: AuditActor): Promise<Offer> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const before = await this.offer(trx, scope, id);
      if (before.scope !== 'organisation') throw ApiError.notFound();
      if (enabled) {
        await trx
          .deleteFrom('offer_location_off')
          .where('location_id', '=', location)
          .where('offer_id', '=', id)
          .execute();
      } else {
        await trx
          .insertInto('offer_location_off')
          .values({ organisation_id: scope.organisationId, location_id: location, offer_id: id })
          .onConflict((oc) => oc.doNothing())
          .execute();
      }
      const after = await this.offer(trx, scope, id);
      if (before.enabledHere !== after.enabledHere) {
        await this.write(
          trx,
          scope,
          actor,
          'offer.state',
          'offer',
          id,
          { enabledHere: before.enabledHere },
          { enabledHere: after.enabledHere },
        );
      }
      return after;
    });
  }

  // ---------------------------------------------------------------- phases

  listPhases(scope: TenantContext): Promise<Phase[]> {
    return this.inScope(scope, async (trx) => {
      await this.checkScope(trx, scope);
      return this.phases(trx, scope);
    });
  }

  createPhase(scope: TenantContext, body: CreatePhaseRequest, actor: AuditActor): Promise<Phase> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      await this.checkScope(trx, scope);
      await this.lockCatalogue(trx, 'phase', location);
      await this.uniquePhaseName(trx, location, body.name, null);
      const last = await trx
        .selectFrom('reservation_phase')
        .select(sql<number>`coalesce(max(position), -1)::int`.as('p'))
        .where('location_id', '=', location)
        .executeTakeFirstOrThrow();
      const row = await trx
        .insertInto('reservation_phase')
        .values({
          organisation_id: scope.organisationId,
          location_id: location,
          ...phaseColumns(body),
          position: last.p + 1,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      const phase = await this.phase(trx, scope, row.id);
      await this.write(trx, scope, actor, 'phase.create', 'phase', row.id, null, phase);
      return phase;
    });
  }

  updatePhase(scope: TenantContext, id: string, body: UpdatePhaseRequest, actor: AuditActor): Promise<Phase> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const before = await this.phase(trx, scope, id, true);
      if (before.version !== body.version) throw stale('phase');
      await this.uniquePhaseName(trx, location, body.name, id);
      await trx
        .updateTable('reservation_phase')
        .set((eb) => ({ ...phaseColumns(body), version: eb('version', '+', 1) }))
        .where('id', '=', id)
        .where('location_id', '=', location)
        .execute();
      const after = await this.phase(trx, scope, id);
      await this.write(trx, scope, actor, 'phase.update', 'phase', id, before, after);
      return after;
    });
  }

  deletePhase(scope: TenantContext, id: string, actor: AuditActor): Promise<void> {
    return this.inScope(scope, async (trx) => {
      const before = await this.phase(trx, scope, id, true);
      if (before.usage > 0) throw inUse('PHASE_IN_USE', 'A reservation carries this phase; switch it off instead.');
      await trx
        .deleteFrom('reservation_phase')
        .where('id', '=', id)
        .where('location_id', '=', locationOf(scope))
        .execute();
      await this.write(trx, scope, actor, 'phase.delete', 'phase', id, before, null);
    });
  }

  /** Every phase of the location, in a new order; the list must name each phase exactly once. */
  reorderPhases(scope: TenantContext, ids: string[], actor: AuditActor): Promise<Phase[]> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      await this.checkScope(trx, scope);
      await this.lockCatalogue(trx, 'phase', location);
      const before = await this.phases(trx, scope);
      const known = new Set(before.map((p) => p.id));
      if (ids.length !== known.size || new Set(ids).size !== ids.length || ids.some((id) => !known.has(id))) {
        throw ApiError.validation([{ field: 'ids', code: 'every_phase_once' }]);
      }
      for (const [position, id] of ids.entries()) {
        await trx
          .updateTable('reservation_phase')
          .set((eb) => ({ position, version: eb('version', '+', 1) }))
          .where('id', '=', id)
          .where('location_id', '=', location)
          .execute();
      }
      const after = await this.phases(trx, scope);
      await this.write(
        trx,
        scope,
        actor,
        'phase.reorder',
        'location',
        location,
        { order: before.map((p) => p.id) },
        { order: ids },
      );
      return after;
    });
  }

  // ------------------------------------------------------------------ tags

  listTags(scope: TenantContext, kind: 'reservation' | 'guest'): Promise<TagDefinition[]> {
    return this.inScope(scope, async (trx) => {
      await this.checkScope(trx, scope);
      const rows = await trx
        .selectFrom('tag_definition')
        .selectAll()
        .where('location_id', '=', locationOf(scope))
        .where('kind', '=', kind)
        .orderBy('name')
        .execute();
      const usage = await this.tagUsage(
        trx,
        locationOf(scope),
        kind,
        rows.map((r) => r.name),
      );
      return rows.map((row) => tagDto(row, usage.get(row.name.toLowerCase()) ?? 0));
    });
  }

  createTag(scope: TenantContext, body: CreateTagRequest, actor: AuditActor): Promise<TagDefinition> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      await this.checkScope(trx, scope);
      await this.lockCatalogue(trx, `tag:${body.kind}`, location);
      await this.uniqueTagName(trx, location, body.kind, body.name, null);
      const row = await trx
        .insertInto('tag_definition')
        .values({
          organisation_id: scope.organisationId,
          location_id: location,
          kind: body.kind,
          name: body.name,
          colour: body.colour.toUpperCase(),
          description: body.description,
          active: body.active,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      const tag = await this.tag(trx, scope, row.id);
      await this.write(trx, scope, actor, 'tag.create', 'tag', row.id, null, tag);
      return tag;
    });
  }

  /** A rename rewrites the name on every reservation or guest record of the location carrying it, in this transaction. */
  updateTag(scope: TenantContext, id: string, body: UpdateTagRequest, actor: AuditActor): Promise<TagDefinition> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const before = await this.tag(trx, scope, id);
      if (before.version !== body.version) throw stale('attribute');
      await this.lockCatalogue(trx, `tag:${before.kind}`, location);
      await this.uniqueTagName(trx, location, before.kind, body.name, id);
      await trx
        .updateTable('tag_definition')
        .set((eb) => ({
          name: body.name,
          colour: body.colour.toUpperCase(),
          description: body.description,
          active: body.active,
          version: eb('version', '+', 1),
        }))
        .where('id', '=', id)
        .where('location_id', '=', location)
        .execute();
      if (body.name !== before.name) {
        if (before.kind === 'reservation') {
          await trx
            .updateTable('reservation')
            .set((eb) => ({
              tags: sql`array_replace(tags, ${before.name}, ${body.name})`,
              version: eb('version', '+', 1),
            }))
            .where('location_id', '=', location)
            .where(sql<boolean>`${before.name} = ANY(tags)`)
            .execute();
        } else {
          await trx
            .updateTable('guest_location_data')
            .set({ tags: sql`array_replace(tags, ${before.name}, ${body.name})` })
            .where('location_id', '=', location)
            .where(sql<boolean>`${before.name} = ANY(tags)`)
            .execute();
        }
      }
      const after = await this.tag(trx, scope, id);
      await this.write(trx, scope, actor, 'tag.update', 'tag', id, before, after);
      return after;
    });
  }

  deleteTag(scope: TenantContext, id: string, actor: AuditActor): Promise<void> {
    return this.inScope(scope, async (trx) => {
      const before = await this.tag(trx, scope, id);
      if (before.usage > 0) throw inUse('TAG_IN_USE', 'This attribute is in use; switch it off instead.');
      await trx
        .deleteFrom('tag_definition')
        .where('id', '=', id)
        .where('location_id', '=', locationOf(scope))
        .execute();
      await this.write(trx, scope, actor, 'tag.delete', 'tag', id, before, null);
    });
  }

  // --------------------------------------------------------------- helpers

  /** The organisation, and the location when the route names one, must be in scope (404 otherwise). */
  private async checkScope(trx: Transaction<DB>, scope: TenantContext): Promise<void> {
    if (scope.locationId) {
      const row = await trx
        .selectFrom('location')
        .select('id')
        .where(this.organisationFilter('location', scope))
        .where('id', '=', scope.locationId)
        .executeTakeFirst();
      if (!row) throw ApiError.notFound();
    } else {
      const row = await trx
        .selectFrom('organisation')
        .select('id')
        .where('id', '=', scope.organisationId)
        .executeTakeFirst();
      if (!row) throw ApiError.notFound();
    }
  }

  /** Serialises changes to one catalogue of one location (unique names, positions). */
  private async lockCatalogue(trx: Transaction<DB>, name: string, location: string): Promise<void> {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`catalogue:${name}:${location}`}))`.execute(trx);
  }

  private async offer(trx: Transaction<DB>, scope: TenantContext, id: string): Promise<Offer> {
    const offer = (await this.listOffersIn(trx, scope)).find((o) => o.id === id);
    if (!offer) throw ApiError.notFound();
    return offer;
  }

  /** An offer this route may change: the location's own at a location route, an HQ offer at the HQ route. */
  private async ownOffer(trx: Transaction<DB>, scope: TenantContext, id: string): Promise<Offer> {
    const offer = await this.offer(trx, scope, id);
    if ((offer.locationId ?? null) !== (scope.locationId ?? null)) throw ApiError.notFound();
    return offer;
  }

  private async listOffersIn(trx: Transaction<DB>, scope: TenantContext): Promise<Offer[]> {
    // Same reading as listOffers, inside the caller's transaction.
    const location = scope.locationId ?? null;
    let query = trx.selectFrom('offer as o').selectAll('o').where('o.organisation_id', '=', scope.organisationId);
    query =
      location === null
        ? query.where('o.location_id', 'is', null)
        : query.where((eb) => eb.or([eb('o.location_id', '=', location), eb('o.location_id', 'is', null)]));
    const rows = (await query.execute()).map((r) => toOfferRow(r as never));
    const off = location
      ? new Set(
          (
            await trx.selectFrom('offer_location_off').select('offer_id').where('location_id', '=', location).execute()
          ).map((r) => r.offer_id),
        )
      : new Set<string>();
    const usage = await this.offerUsage(
      trx,
      rows.map((r) => r.id),
      location,
    );
    return rows.map((row) => offerDto(row, !off.has(row.id), usage.get(row.id)));
  }

  /** Live reservations per offer: from now on, and in total (at the location, or across the organisation). */
  private async offerUsage(
    trx: Transaction<DB>,
    ids: string[],
    location: string | null,
  ): Promise<Map<string, { upcoming: number; total: number; month: number }>> {
    if (ids.length === 0) return new Map();
    const now = this.clock.now();
    let query = trx
      .selectFrom('reservation')
      .select([
        'offer_id',
        sql<number>`count(*)::int`.as('total'),
        sql<number>`count(*) FILTER (WHERE start_at >= ${now})::int`.as('upcoming'),
        // FEAT-024 P9: this month on each reservation's own wall clock (ADR 0016), never the server's.
        sql<number>`count(*) FILTER (WHERE date_trunc('month', business_date) = date_trunc('month', (${now}::timestamptz AT TIME ZONE time_zone)::date))::int`.as(
          'month',
        ),
      ])
      .where('offer_id', 'in', ids)
      .where('booking_status', 'in', ['confirmed', 'request'])
      .groupBy('offer_id');
    if (location) query = query.where('location_id', '=', location);
    const rows = await query.execute();
    return new Map(rows.map((r) => [r.offer_id!, { upcoming: r.upcoming, total: r.total, month: r.month }]));
  }

  private async phases(trx: Transaction<DB>, scope: TenantContext): Promise<Phase[]> {
    const location = locationOf(scope);
    const rows = await trx
      .selectFrom('reservation_phase as p')
      .selectAll('p')
      .select((eb) =>
        eb
          .selectFrom('reservation as r')
          .select(sql<number>`count(*)::int`.as('n'))
          .whereRef('r.phase_id', '=', 'p.id')
          .where('r.location_id', '=', location)
          .as('usage'),
      )
      .where('p.location_id', '=', location)
      .orderBy('p.position')
      .execute();
    return rows.map((row) => phaseDto(row, row.usage ?? 0));
  }

  private async phase(trx: Transaction<DB>, scope: TenantContext, id: string, forUpdate = false): Promise<Phase> {
    if (forUpdate) {
      await trx.selectFrom('reservation_phase').select('id').where('id', '=', id).forUpdate().execute();
    }
    const phase = (await this.phases(trx, scope)).find((p) => p.id === id);
    if (!phase) throw ApiError.notFound();
    return phase;
  }

  private async uniquePhaseName(trx: Transaction<DB>, location: string, name: string, except: string | null) {
    let query = trx
      .selectFrom('reservation_phase')
      .select('id')
      .where('location_id', '=', location)
      .where(sql<boolean>`lower(name) = lower(${name})`);
    if (except) query = query.where('id', '!=', except);
    if (await query.executeTakeFirst()) throw ApiError.validation([{ field: 'name', code: 'taken' }]);
  }

  private async tag(trx: Transaction<DB>, scope: TenantContext, id: string): Promise<TagDefinition> {
    const location = locationOf(scope);
    const row = await trx
      .selectFrom('tag_definition')
      .selectAll()
      .where('id', '=', id)
      .where('location_id', '=', location)
      .forUpdate()
      .executeTakeFirst();
    if (!row) throw ApiError.notFound();
    const usage = await this.tagUsage(trx, location, row.kind as 'reservation' | 'guest', [row.name]);
    return tagDto(row, usage.get(row.name.toLowerCase()) ?? 0);
  }

  private async uniqueTagName(
    trx: Transaction<DB>,
    location: string,
    kind: string,
    name: string,
    except: string | null,
  ) {
    let query = trx
      .selectFrom('tag_definition')
      .select('id')
      .where('location_id', '=', location)
      .where('kind', '=', kind)
      .where(sql<boolean>`lower(name) = lower(${name})`);
    if (except) query = query.where('id', '!=', except);
    if (await query.executeTakeFirst()) throw ApiError.validation([{ field: 'name', code: 'taken' }]);
  }

  /** How many reservations (any) or guest records of the location carry each name. */
  private async tagUsage(
    trx: Transaction<DB>,
    location: string,
    kind: 'reservation' | 'guest',
    names: string[],
  ): Promise<Map<string, number>> {
    if (names.length === 0) return new Map();
    const table = kind === 'reservation' ? 'reservation' : 'guest_location_data';
    const rows = await sql<{ name: string; n: number }>`
      SELECT t.name, count(x.*)::int AS n
      FROM unnest(${names}::text[]) AS t(name)
      LEFT JOIN ${sql.table(table)} x ON x.location_id = ${location} AND t.name = ANY(x.tags)
      GROUP BY t.name`.execute(trx);
    return new Map(rows.rows.map((r) => [r.name.toLowerCase(), r.n]));
  }

  private async write(
    trx: Transaction<DB>,
    scope: TenantContext,
    actor: AuditActor,
    action: string,
    entityType: string,
    entityId: string,
    before: unknown,
    after: unknown,
  ): Promise<void> {
    await this.audit.tenant(
      trx,
      {
        organisationId: scope.organisationId,
        locationId: scope.locationId ?? null,
        ...actor,
        action,
        entityType,
        entityId,
        before: (before ?? null) as never,
        after: (after ?? null) as never,
      },
      this.clock.now(),
    );
  }
}

function offerColumns(body: CreateOfferRequest) {
  return {
    name: body.name,
    description: body.description,
    // FEAT-019: left out = unchanged (Kysely skips undefined).
    translations: body.translations === undefined ? undefined : JSON.stringify(cleanTranslations(body.translations)),
    weekdays: [...body.weekdays].sort(),
    from_time: body.fromTime,
    to_time: body.toTime,
    min_party: body.minParty,
    max_party: body.maxParty,
    valid_from: body.validFrom,
    valid_to: body.validTo,
    active: body.active,
    online: body.online,
  };
}

function offerDto(
  row: OfferRow,
  enabledHere: boolean,
  usage: { upcoming: number; total: number; month: number } | undefined,
): Offer {
  return {
    id: row.id,
    scope: row.locationId === null ? 'organisation' : 'location',
    locationId: row.locationId,
    name: row.name,
    description: row.description,
    translations: row.translations,
    weekdays: row.weekdays,
    fromTime: row.fromTime,
    toTime: row.toTime,
    minParty: row.minParty,
    maxParty: row.maxParty,
    validFrom: row.validFrom,
    validTo: row.validTo,
    active: row.active,
    online: row.online,
    archived: row.archived,
    enabledHere,
    usage: usage ?? { upcoming: 0, total: 0, month: 0 },
    version: row.version,
  };
}

function phaseColumns(body: CreatePhaseRequest) {
  return { stage: body.stage, icon: body.icon, name: body.name, description: body.description, active: body.active };
}

function phaseDto(
  row: {
    id: string;
    stage: string;
    icon: string;
    name: string;
    description: string | null;
    active: boolean;
    position: number;
    version: number;
  },
  usage: number,
): Phase {
  return {
    id: row.id,
    stage: row.stage as Phase['stage'],
    icon: row.icon as Phase['icon'],
    name: row.name,
    description: row.description,
    active: row.active,
    position: row.position,
    usage,
    version: row.version,
  };
}

function tagDto(
  row: {
    id: string;
    kind: string;
    name: string;
    colour: string;
    description: string | null;
    active: boolean;
    version: number;
  },
  usage: number,
): TagDefinition {
  return {
    id: row.id,
    kind: row.kind as TagDefinition['kind'],
    name: row.name,
    colour: row.colour,
    description: row.description,
    active: row.active,
    usage,
    version: row.version,
  };
}

function stale(what: string): ApiError {
  return ApiError.conflict('STALE_VERSION', `The ${what} was changed by someone else; reload and try again.`);
}

function inUse(code: string, message: string): ApiError {
  return ApiError.conflict(code, message);
}

function locationOf(scope: TenantContext): string {
  if (!scope.locationId) throw new Error('route without :locationId');
  return scope.locationId;
}
