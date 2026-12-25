import { Inject, Injectable } from '@nestjs/common';
import type {
  Combination,
  CreateCombinationRequest,
  CreateTableBlockRequest,
  CreateTableRequest,
  CreateZoneRequest,
  Floor,
  LocalMoment,
  Table,
  TableAttribute,
  TableBlock,
  TableBlockQuery,
  UpdateCombinationRequest,
  UpdateTableBlockRequest,
  UpdateTableRequest,
  UpdateZoneOverbookingRequest,
  UpdateZoneRequest,
  Zone,
} from '@guestit/contracts';
import { addDays, boundaryInstant, isTimeZone, resolveLocal, toLocal } from '@guestit/backend';
import { type Selectable, sql, type Transaction } from 'kysely';
import { ApiError, type ErrorDetail } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type {
  DB,
  FloorTable as TableRow,
  TableBlock as BlockRow,
  TableCombination as CombinationRow,
  Zone as ZoneRow,
} from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { type AuditActor, AuditWriter } from '../audit/audit-writer';
import { ScopedRepository } from '../tenancy/scoped-repository';

/**
 * The floor of one location (block B10): zones, tables, combinations and
 * table blocks. Every method runs in the caller's scope (organisation and
 * location context, row-level security); every change is validated,
 * version-checked and audited in its transaction. Objects in use are
 * archived; a DELETE succeeds only while nothing refers to the object (the
 * database's RESTRICT foreign keys are the last word; reservations add theirs
 * in block B13). No change here moves a reservation (CLAUDE.md §7).
 */
@Injectable()
export class FloorRepository extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    super(database);
  }

  // ---- zones ----

  listZones(scope: TenantContext, includeArchived: boolean): Promise<Zone[]> {
    return this.inScope(scope, async (trx) => {
      await this.location(trx, scope);
      return loadZones(trx, locationOf(scope), { includeArchived });
    });
  }

  createZone(scope: TenantContext, body: CreateZoneRequest, actor: AuditActor): Promise<Zone> {
    return this.inScope(scope, async (trx) => {
      await this.location(trx, scope);
      const row = await trx
        .insertInto('zone')
        .values({ organisation_id: scope.organisationId, location_id: locationOf(scope), ...zoneColumns(body) })
        .returningAll()
        .executeTakeFirstOrThrow();
      const zone = toZone(row);
      await this.record(trx, scope, actor, 'floor.zone_created', 'zone', zone.id, undefined, auditOf(zone));
      return zone;
    });
  }

  updateZone(scope: TenantContext, id: string, body: UpdateZoneRequest, actor: AuditActor): Promise<Zone> {
    return this.inScope(scope, async (trx) => {
      await this.location(trx, scope);
      const before = await this.lockZone(trx, scope, id, body.version);
      const row = await trx
        .updateTable('zone')
        .set((eb) => ({
          ...zoneColumns(body),
          archived_at: archivedAt(body.archived, before.archivedAt, this.clock.now()),
          version: eb('version', '+', 1),
        }))
        .where('location_id', '=', locationOf(scope))
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
      const after = toZone(row);
      await this.record(
        trx,
        scope,
        actor,
        changeAction('zone', before, after),
        'zone',
        id,
        auditOf(before),
        auditOf(after),
      );
      return after;
    });
  }

  updateOverbooking(
    scope: TenantContext,
    id: string,
    body: UpdateZoneOverbookingRequest,
    actor: AuditActor,
  ): Promise<Zone> {
    return this.inScope(scope, async (trx) => {
      await this.location(trx, scope);
      const before = await this.lockZone(trx, scope, id, body.version);
      const row = await trx
        .updateTable('zone')
        .set((eb) => ({ overbook_pct: body.overbookPct, version: eb('version', '+', 1) }))
        .where('location_id', '=', locationOf(scope))
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
      const after = toZone(row);
      await this.record(
        trx,
        scope,
        actor,
        'floor.zone_overbooking_changed',
        'zone',
        id,
        { overbookPct: before.overbookPct },
        { overbookPct: after.overbookPct },
      );
      return after;
    });
  }

  /**
   * FEAT-013 item 2: a new order of the location's live zones; the list names
   * each live zone exactly once (422 `ids` `every_zone_once`). Every screen
   * lists zones by `sort_order`. Archived zones keep their place behind.
   */
  reorderZones(scope: TenantContext, ids: string[], actor: AuditActor): Promise<Zone[]> {
    return this.inScope(scope, async (trx) => {
      await this.location(trx, scope);
      const location = locationOf(scope);
      const live = await trx
        .selectFrom('zone')
        .select(['id', 'sort_order'])
        .where('location_id', '=', location)
        .where('archived_at', 'is', null)
        .orderBy('sort_order')
        .orderBy('id')
        .forUpdate()
        .execute();
      const known = new Set(live.map((zone) => zone.id));
      if (ids.length !== known.size || new Set(ids).size !== ids.length || ids.some((id) => !known.has(id))) {
        throw ApiError.validation([{ field: 'ids', code: 'every_zone_once' }]);
      }
      for (const [position, id] of ids.entries()) {
        const current = live.find((zone) => zone.id === id)!;
        if (current.sort_order === position) continue;
        await trx
          .updateTable('zone')
          .set((eb) => ({ sort_order: position, version: eb('version', '+', 1) }))
          .where('location_id', '=', location)
          .where('id', '=', id)
          .execute();
      }
      await this.record(
        trx,
        scope,
        actor,
        'floor.zones_reordered',
        'location',
        location,
        { order: live.map((zone) => zone.id) },
        { order: ids },
      );
      return loadZones(trx, location, { includeArchived: false });
    });
  }

  deleteZone(scope: TenantContext, id: string, actor: AuditActor): Promise<void> {
    return this.inScope(scope, async (trx) => {
      await this.location(trx, scope);
      const zone = await findOne(trx, 'zone', locationOf(scope), id);
      if (!zone) throw ApiError.notFound();
      const used = await trx
        .selectFrom('floor_table')
        .select('id')
        .where('location_id', '=', locationOf(scope))
        .where('zone_id', '=', id)
        .union(
          trx
            .selectFrom('table_combination')
            .select('id')
            .where('location_id', '=', locationOf(scope))
            .where('zone_id', '=', id),
        )
        .limit(1)
        .executeTakeFirst();
      if (used) throw inUse('ZONE_IN_USE', 'This zone still has tables or combinations; archive it instead.');
      await this.remove(trx, 'zone', scope, id, 'ZONE_IN_USE');
      await this.record(
        trx,
        scope,
        actor,
        'floor.zone_deleted',
        'zone',
        id,
        auditOf(toZone(zone as Selectable<ZoneRow>)),
        {},
      );
    });
  }

  // ---- tables ----

  listTables(scope: TenantContext, query: { zoneId?: string; includeArchived?: boolean }): Promise<Table[]> {
    return this.inScope(scope, async (trx) => {
      await this.location(trx, scope);
      return loadTables(trx, locationOf(scope), {
        zoneId: query.zoneId,
        includeArchived: query.includeArchived ?? false,
      });
    });
  }

  createTable(scope: TenantContext, body: CreateTableRequest, actor: AuditActor): Promise<Table> {
    validateTable(body);
    return this.inScope(scope, async (trx) => {
      await this.location(trx, scope);
      await this.liveZone(trx, scope, body.zoneId);
      const row = await trx
        .insertInto('floor_table')
        .values({ organisation_id: scope.organisationId, location_id: locationOf(scope), ...tableColumns(body) })
        .returningAll()
        .executeTakeFirstOrThrow();
      const table = toTable(row);
      await this.record(trx, scope, actor, 'floor.table_created', 'table', table.id, undefined, auditOf(table));
      return table;
    });
  }

  updateTable(scope: TenantContext, id: string, body: UpdateTableRequest, actor: AuditActor): Promise<Table> {
    validateTable(body);
    return this.inScope(scope, async (trx) => {
      await this.location(trx, scope);
      const current = await trx
        .selectFrom('floor_table')
        .selectAll()
        .where('location_id', '=', locationOf(scope))
        .where('id', '=', id)
        .forUpdate()
        .executeTakeFirst();
      if (!current) throw ApiError.notFound();
      if (current.version !== body.version) throw stale('table');
      const before = toTable(current);
      if (body.zoneId !== before.zoneId) {
        await this.liveZone(trx, scope, body.zoneId);
        const member = await trx
          .selectFrom('combination_table')
          .select('combination_id')
          .where('table_id', '=', id)
          .executeTakeFirst();
        if (member) {
          throw ApiError.conflict(
            'TABLE_IN_COMBINATION',
            'This table belongs to a combination of its zone; take it out of the combination first.',
          );
        }
      }
      const row = await trx
        .updateTable('floor_table')
        .set((eb) => ({
          ...tableColumns(body),
          archived_at: archivedAt(body.archived, before.archivedAt, this.clock.now()),
          version: eb('version', '+', 1),
        }))
        .where('location_id', '=', locationOf(scope))
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
      const after = toTable(row);
      await this.record(
        trx,
        scope,
        actor,
        changeAction('table', before, after),
        'table',
        id,
        auditOf(before),
        auditOf(after),
      );
      return after;
    });
  }

  deleteTable(scope: TenantContext, id: string, actor: AuditActor): Promise<void> {
    return this.inScope(scope, async (trx) => {
      await this.location(trx, scope);
      const table = await findOne(trx, 'floor_table', locationOf(scope), id);
      if (!table) throw ApiError.notFound();
      const member = await trx
        .selectFrom('combination_table')
        .select('table_id')
        .where('table_id', '=', id)
        .executeTakeFirst();
      const block = await trx.selectFrom('table_block').select('id').where('table_id', '=', id).executeTakeFirst();
      if (member || block) {
        throw inUse('TABLE_IN_USE', 'A combination or a block refers to this table; archive it instead.');
      }
      await this.remove(trx, 'floor_table', scope, id, 'TABLE_IN_USE');
      await this.record(
        trx,
        scope,
        actor,
        'floor.table_deleted',
        'table',
        id,
        auditOf(toTable(table as Selectable<TableRow>)),
        {},
      );
    });
  }

  // ---- combinations ----

  listCombinations(
    scope: TenantContext,
    query: { zoneId?: string; includeArchived?: boolean },
  ): Promise<Combination[]> {
    return this.inScope(scope, async (trx) => {
      await this.location(trx, scope);
      return loadCombinations(trx, locationOf(scope), {
        zoneId: query.zoneId,
        includeArchived: query.includeArchived ?? false,
      });
    });
  }

  createCombination(scope: TenantContext, body: CreateCombinationRequest, actor: AuditActor): Promise<Combination> {
    validateCombination(body);
    return this.inScope(scope, async (trx) => {
      await this.location(trx, scope);
      await this.liveZone(trx, scope, body.zoneId);
      await this.checkMembers(trx, scope, body, []);
      const row = await trx
        .insertInto('table_combination')
        .values({ organisation_id: scope.organisationId, location_id: locationOf(scope), ...combinationColumns(body) })
        .returning('id')
        .executeTakeFirstOrThrow();
      await writeMembers(trx, scope, row.id, body);
      const [combination] = await loadCombinations(trx, locationOf(scope), { includeArchived: true, ids: [row.id] });
      await this.record(
        trx,
        scope,
        actor,
        'floor.combination_created',
        'combination',
        row.id,
        undefined,
        auditOf(combination!),
      );
      return combination!;
    });
  }

  /**
   * DR-207: the combination of exactly these tables, for staff who put tables
   * together for one party. An existing one is used, an archived one restored;
   * otherwise it is made, with the seats of its tables together, and stays.
   * Guests are not offered it online until the restaurant says so, a restored
   * one neither (DR-210). In the caller's transaction; one at a time per
   * location, so two staff members never make the same one twice. `mayCreate`
   * refuses who may not add one.
   */
  async joinTables(
    trx: Transaction<DB>,
    scope: TenantContext,
    tableIds: readonly string[],
    actor: AuditActor,
    mayCreate: () => Promise<void>,
  ): Promise<string> {
    const location = locationOf(scope);
    const wanted = [...new Set(tableIds)];
    if (wanted.length !== tableIds.length || wanted.length < 2) {
      throw ApiError.validation([{ field: 'seat.ids', code: 'duplicate' }]);
    }
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`join-tables:${location}`}, 0))`.execute(trx);
    const tables = (await loadTables(trx, location, { includeArchived: true })).filter((t) => wanted.includes(t.id));
    if (tables.length !== wanted.length) throw ApiError.validation([{ field: 'seat.ids', code: 'unknown_table' }]);
    const zoneId = tables[0]!.zoneId;
    if (tables.some((table) => table.zoneId !== zoneId)) {
      throw ApiError.validation([{ field: 'seat.ids', code: 'other_zone' }]);
    }
    if (tables.some((table) => table.archived)) {
      throw ApiError.validation([{ field: 'seat.ids', code: 'table_archived' }]);
    }
    const same = (await loadCombinations(trx, location, { zoneId, includeArchived: true })).filter(
      (c) => c.tableIds.length === wanted.length && c.tableIds.every((id) => wanted.includes(id)),
    );
    const live = same.find((c) => !c.archived);
    if (live) return live.id;
    await mayCreate();
    await this.liveZone(trx, scope, zoneId);
    const archived = same[0];
    if (archived) {
      await trx
        .updateTable('table_combination')
        .set((eb) => ({ archived_at: null, online_bookable: false, version: eb('version', '+', 1) }))
        .where('location_id', '=', location)
        .where('id', '=', archived.id)
        .execute();
      await this.recordCombination(trx, scope, actor, 'floor.combination_restored', archived.id, auditOf(archived));
      return archived.id;
    }
    const seats = Math.min(
      500,
      tables.reduce((sum, table) => sum + table.seats, 0),
    );
    const body: CreateCombinationRequest = {
      zoneId,
      name: tables
        .map((table) => table.label)
        .join(' + ')
        .slice(0, 100)
        .trim(),
      tableIds: tables.map((table) => table.id),
      seats,
      // A party that fits one of the tables does not need them together.
      minParty: Math.min(seats, Math.max(...tables.map((table) => table.seats)) + 1),
      onlineBookable: false,
    };
    const row = await trx
      .insertInto('table_combination')
      .values({ organisation_id: scope.organisationId, location_id: location, ...combinationColumns(body) })
      .returning('id')
      .executeTakeFirstOrThrow();
    await writeMembers(trx, scope, row.id, body);
    await this.recordCombination(trx, scope, actor, 'floor.combination_created', row.id, undefined);
    return row.id;
  }

  private async recordCombination(
    trx: Transaction<DB>,
    scope: TenantContext,
    actor: AuditActor,
    action: string,
    id: string,
    before: Record<string, unknown> | undefined,
  ): Promise<void> {
    const [after] = await loadCombinations(trx, locationOf(scope), { includeArchived: true, ids: [id] });
    await this.record(trx, scope, actor, action, 'combination', id, before, auditOf(after!));
  }

  updateCombination(
    scope: TenantContext,
    id: string,
    body: UpdateCombinationRequest,
    actor: AuditActor,
  ): Promise<Combination> {
    validateCombination(body);
    return this.inScope(scope, async (trx) => {
      await this.location(trx, scope);
      const current = await trx
        .selectFrom('table_combination')
        .select(['id', 'version'])
        .where('location_id', '=', locationOf(scope))
        .where('id', '=', id)
        .forUpdate()
        .executeTakeFirst();
      if (!current) throw ApiError.notFound();
      if (current.version !== body.version) throw stale('combination');
      const [before] = await loadCombinations(trx, locationOf(scope), { includeArchived: true, ids: [id] });
      if (body.zoneId !== before!.zoneId) await this.liveZone(trx, scope, body.zoneId);
      await this.checkMembers(trx, scope, body, before!.zoneId === body.zoneId ? before!.tableIds : []);
      await trx
        .updateTable('table_combination')
        .set((eb) => ({
          ...combinationColumns(body),
          archived_at: archivedAt(body.archived, before!.archivedAt, this.clock.now()),
          version: eb('version', '+', 1),
        }))
        .where('location_id', '=', locationOf(scope))
        .where('id', '=', id)
        .execute();
      await trx.deleteFrom('combination_table').where('combination_id', '=', id).execute();
      await writeMembers(trx, scope, id, body);
      const [after] = await loadCombinations(trx, locationOf(scope), { includeArchived: true, ids: [id] });
      await this.record(
        trx,
        scope,
        actor,
        changeAction('combination', before!, after!),
        'combination',
        id,
        auditOf(before!),
        auditOf(after!),
      );
      return after!;
    });
  }

  deleteCombination(scope: TenantContext, id: string, actor: AuditActor): Promise<void> {
    return this.inScope(scope, async (trx) => {
      await this.location(trx, scope);
      const [combination] = await loadCombinations(trx, locationOf(scope), { includeArchived: true, ids: [id] });
      if (!combination) throw ApiError.notFound();
      // Its member links go with it (ON DELETE CASCADE); a reservation (block B13) blocks it.
      await this.remove(trx, 'table_combination', scope, id, 'COMBINATION_IN_USE');
      await this.record(trx, scope, actor, 'floor.combination_deleted', 'combination', id, auditOf(combination), {});
    });
  }

  // ---- table blocks ----

  listBlocks(scope: TenantContext, query: TableBlockQuery): Promise<TableBlock[]> {
    return this.inScope(scope, async (trx) => {
      const { timezone } = await this.location(trx, scope);
      const from = query.from ?? toLocal(this.clock.now(), timezone).date;
      if (query.to && query.to < from) throw ApiError.validation([{ field: 'to', code: 'before_from' }]);
      return loadBlocks(trx, locationOf(scope), timezone, {
        from: boundaryInstant(from, '00:00', timezone),
        to: query.to ? boundaryInstant(addDays(query.to, 1), '00:00', timezone) : undefined,
        tableId: query.tableId,
      });
    });
  }

  createBlock(scope: TenantContext, body: CreateTableBlockRequest, actor: AuditActor): Promise<TableBlock> {
    return this.inScope(scope, async (trx) => {
      const { timezone } = await this.location(trx, scope);
      const period = blockPeriod(body, timezone);
      await this.knownTable(trx, scope, body.tableId);
      const row = await this.writeBlock(() =>
        trx
          .insertInto('table_block')
          .values({
            organisation_id: scope.organisationId,
            location_id: locationOf(scope),
            table_id: body.tableId,
            starts_at: period.startsAt,
            ends_at: period.endsAt,
            reason: body.reason,
            note: noteOf(body.note),
            created_by: actor.actorId,
          })
          .returningAll()
          .executeTakeFirstOrThrow(),
      );
      const block = toBlock(row, timezone);
      await this.record(trx, scope, actor, 'floor.block_created', 'table_block', block.id, undefined, auditOf(block));
      return block;
    });
  }

  updateBlock(scope: TenantContext, id: string, body: UpdateTableBlockRequest, actor: AuditActor): Promise<TableBlock> {
    return this.inScope(scope, async (trx) => {
      const { timezone } = await this.location(trx, scope);
      const current = await trx
        .selectFrom('table_block')
        .selectAll()
        .where('location_id', '=', locationOf(scope))
        .where('id', '=', id)
        .forUpdate()
        .executeTakeFirst();
      if (!current) throw ApiError.notFound();
      if (current.version !== body.version) throw stale('block');
      const period = blockPeriod(body, timezone);
      await this.knownTable(trx, scope, body.tableId);
      const row = await this.writeBlock(() =>
        trx
          .updateTable('table_block')
          .set((eb) => ({
            table_id: body.tableId,
            starts_at: period.startsAt,
            ends_at: period.endsAt,
            reason: body.reason,
            note: noteOf(body.note),
            version: eb('version', '+', 1),
          }))
          .where('location_id', '=', locationOf(scope))
          .where('id', '=', id)
          .returningAll()
          .executeTakeFirstOrThrow(),
      );
      const before = toBlock(current, timezone);
      const after = toBlock(row, timezone);
      await this.record(trx, scope, actor, 'floor.block_updated', 'table_block', id, auditOf(before), auditOf(after));
      return after;
    });
  }

  deleteBlock(scope: TenantContext, id: string, actor: AuditActor): Promise<void> {
    return this.inScope(scope, async (trx) => {
      const { timezone } = await this.location(trx, scope);
      const row = await trx
        .deleteFrom('table_block')
        .where('location_id', '=', locationOf(scope))
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirst();
      if (!row) throw ApiError.notFound();
      await this.record(
        trx,
        scope,
        actor,
        'floor.block_deleted',
        'table_block',
        id,
        auditOf(toBlock(row, timezone)),
        {},
      );
    });
  }

  // ---- the floor model ----

  floor(scope: TenantContext, query: { date?: string; includeArchived?: boolean }): Promise<Floor> {
    return this.inScope(scope, async (trx) => {
      const { timezone } = await this.location(trx, scope);
      const locationId = locationOf(scope);
      const date = query.date ?? toLocal(this.clock.now(), timezone).date;
      const includeArchived = query.includeArchived ?? false;
      const [zones, tables, combinations, blocks] = await Promise.all([
        loadZones(trx, locationId, { includeArchived }),
        loadTables(trx, locationId, { includeArchived }),
        loadCombinations(trx, locationId, { includeArchived }),
        loadBlocks(trx, locationId, timezone, {
          from: boundaryInstant(date, '00:00', timezone),
          to: boundaryInstant(addDays(date, 1), '00:00', timezone),
        }),
      ]);
      return { locationId, timeZone: timezone, date, zones, tables, combinations, blocks };
    });
  }

  // ---- helpers ----

  private async location(trx: Transaction<DB>, scope: TenantContext): Promise<{ timezone: string }> {
    const row = await trx
      .selectFrom('location')
      .select(['timezone'])
      .where(this.organisationFilter('location', scope))
      .where('id', '=', locationOf(scope))
      .executeTakeFirst();
    if (!row) throw ApiError.notFound();
    if (!isTimeZone(row.timezone)) throw new Error('location has an unknown time zone');
    return row;
  }

  private async lockZone(trx: Transaction<DB>, scope: TenantContext, id: string, version: number): Promise<Zone> {
    const row = await trx
      .selectFrom('zone')
      .selectAll()
      .where('location_id', '=', locationOf(scope))
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirst();
    if (!row) throw ApiError.notFound();
    if (row.version !== version) throw stale('zone');
    return toZone(row);
  }

  /** A zone of this location that is not archived; otherwise 422 on zoneId. */
  private async liveZone(trx: Transaction<DB>, scope: TenantContext, zoneId: string): Promise<void> {
    const zone = await findOne(trx, 'zone', locationOf(scope), zoneId);
    if (!zone) throw ApiError.validation([{ field: 'zoneId', code: 'unknown_zone' }]);
    if (zone.archived_at !== null) throw ApiError.validation([{ field: 'zoneId', code: 'zone_archived' }]);
  }

  private async knownTable(trx: Transaction<DB>, scope: TenantContext, tableId: string): Promise<void> {
    const table = await findOne(trx, 'floor_table', locationOf(scope), tableId);
    if (!table) throw ApiError.validation([{ field: 'tableId', code: 'unknown_table' }]);
  }

  /**
   * Every member is a table of this location in the combination's zone; a
   * table added now must be live (members kept from before may since have
   * been archived).
   */
  private async checkMembers(
    trx: Transaction<DB>,
    scope: TenantContext,
    body: CreateCombinationRequest,
    kept: string[],
  ): Promise<void> {
    const rows = await trx
      .selectFrom('floor_table')
      .select(['id', 'zone_id', 'archived_at'])
      .where('location_id', '=', locationOf(scope))
      .where('id', 'in', body.tableIds)
      .execute();
    const byId = new Map(rows.map((row) => [row.id, row]));
    const details: ErrorDetail[] = [];
    body.tableIds.forEach((tableId, index) => {
      const row = byId.get(tableId);
      const field = `tableIds.${index}`;
      if (!row) details.push({ field, code: 'unknown_table' });
      else if (row.zone_id !== body.zoneId) details.push({ field, code: 'other_zone' });
      else if (row.archived_at !== null && !kept.includes(tableId)) details.push({ field, code: 'table_archived' });
    });
    if (details.length > 0) throw ApiError.validation(details);
  }

  private async writeBlock<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if ((error as { code?: string }).code === '23P01') {
        throw ApiError.conflict('BLOCK_OVERLAP', 'Another block of this table covers part of this period.');
      }
      throw error;
    }
  }

  private async remove(
    trx: Transaction<DB>,
    table: 'zone' | 'floor_table' | 'table_combination',
    scope: TenantContext,
    id: string,
    code: string,
  ): Promise<void> {
    try {
      await trx.deleteFrom(table).where('location_id', '=', locationOf(scope)).where('id', '=', id).execute();
    } catch (error) {
      // The database is the last word: a reference added by a later block (or a concurrent request) wins.
      if ((error as { code?: string }).code === '23503')
        throw inUse(code, 'Something still refers to this; archive it instead.');
      throw error;
    }
  }

  private record(
    trx: Transaction<DB>,
    scope: TenantContext,
    actor: AuditActor,
    action: string,
    entityType: string,
    entityId: string,
    before: Record<string, unknown> | undefined,
    after: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.tenant(
      trx,
      {
        organisationId: scope.organisationId,
        locationId: locationOf(scope),
        ...actor,
        action,
        entityType,
        entityId,
        before,
        after,
      },
      this.clock.now(),
    );
  }
}

function locationOf(scope: TenantContext): string {
  // The guard put :locationId into the scope after checking it is a UUID.
  if (!scope.locationId) throw new Error('route without :locationId');
  return scope.locationId;
}

const stale = (what: string) =>
  ApiError.conflict('STALE_VERSION', `The ${what} was changed by someone else; reload and try again.`);

const inUse = (code: string, message: string) => ApiError.conflict(code, message);

function archivedAt(archived: boolean, current: string | null, now: Date): Date | null {
  if (!archived) return null;
  return current ? new Date(current) : now;
}

function changeAction(entity: string, before: { archived: boolean }, after: { archived: boolean }): string {
  if (!before.archived && after.archived) return `floor.${entity}_archived`;
  if (before.archived && !after.archived) return `floor.${entity}_restored`;
  return `floor.${entity}_updated`;
}

/** Restaurant configuration only; no personal data. */
function auditOf(value: { createdAt: string; updatedAt: string; locationId: string }): Record<string, unknown> {
  const { createdAt: _c, updatedAt: _u, locationId: _l, ...fields } = value;
  return fields;
}

async function findOne(trx: Transaction<DB>, table: 'zone' | 'floor_table', locationId: string, id: string) {
  return trx
    .selectFrom(table)
    .selectAll()
    .where('location_id', '=', locationId)
    .where('id', '=', id)
    .executeTakeFirst();
}

// ---- validation (meaning; the contract checks shapes) ----

function validateTable(body: CreateTableRequest): void {
  const details: ErrorDetail[] = [];
  if ((body.minParty ?? 1) > body.seats) details.push({ field: 'minParty', code: 'above_seats' });
  const attributes = body.attributes ?? [];
  if (new Set(attributes).size !== attributes.length) details.push({ field: 'attributes', code: 'duplicate' });
  if (details.length > 0) throw ApiError.validation(details);
}

function validateCombination(body: CreateCombinationRequest): void {
  const details: ErrorDetail[] = [];
  if ((body.minParty ?? 1) > body.seats) details.push({ field: 'minParty', code: 'above_seats' });
  const seen = new Set<string>();
  body.tableIds.forEach((tableId, index) => {
    if (seen.has(tableId)) details.push({ field: `tableIds.${index}`, code: 'duplicate' });
    seen.add(tableId);
  });
  if (details.length > 0) throw ApiError.validation(details);
}

/** The two local moments as UTC instants in the location's zone (ADR 0016). */
function blockPeriod(body: CreateTableBlockRequest, zone: string): { startsAt: Date; endsAt: Date } {
  const instant = (moment: LocalMoment, field: string): Date => {
    const resolution = resolveLocal(moment.date, moment.time, zone, moment.occurrence);
    if (resolution.kind === 'nonexistent') throw ApiError.nonexistentLocalTime(field);
    if (resolution.kind === 'ambiguous') {
      throw ApiError.ambiguousLocalTime(
        field,
        resolution.options.map((option) => ({
          occurrence: option.occurrence,
          at: option.instant.toISOString(),
          offsetMinutes: option.offsetMinutes,
        })),
      );
    }
    return resolution.instant;
  };
  const startsAt = instant(body.from, 'from');
  const endsAt = instant(body.until, 'until');
  if (endsAt.getTime() <= startsAt.getTime()) throw ApiError.validation([{ field: 'until', code: 'not_after_from' }]);
  if (endsAt.getTime() - startsAt.getTime() > 366 * 86_400_000) {
    throw ApiError.validation([{ field: 'until', code: 'range_too_long' }]);
  }
  return { startsAt, endsAt };
}

const noteOf = (note: string | null | undefined) => (note?.trim() ? note.trim() : null);

// ---- columns and reading ----

function zoneColumns(body: CreateZoneRequest) {
  return {
    name: body.name,
    online_bookable: body.onlineBookable ?? true,
    priority: body.priority ?? 0,
    sort_order: body.sortOrder ?? 0,
    // DR-191 (B): left out = the column default (`instant`) on create, unchanged on update.
    booking_mode: body.bookingMode,
  };
}

function tableColumns(body: CreateTableRequest) {
  return {
    zone_id: body.zoneId,
    label: body.label,
    seats: body.seats,
    min_party: body.minParty ?? 1,
    shape: body.shape ?? 'rectangle',
    priority: body.priority ?? 0,
    online_bookable: body.onlineBookable ?? true,
    excluded: body.excluded ?? false,
    attributes: [...(body.attributes ?? [])].sort(),
    sort_order: body.sortOrder ?? 0,
  };
}

function combinationColumns(body: CreateCombinationRequest) {
  return {
    zone_id: body.zoneId,
    name: body.name,
    seats: body.seats,
    min_party: body.minParty ?? 1,
    priority: body.priority ?? 0,
    online_bookable: body.onlineBookable ?? true,
  };
}

async function writeMembers(
  trx: Transaction<DB>,
  scope: TenantContext,
  combinationId: string,
  body: CreateCombinationRequest,
): Promise<void> {
  await trx
    .insertInto('combination_table')
    .values(
      body.tableIds.map((tableId) => ({
        combination_id: combinationId,
        table_id: tableId,
        organisation_id: scope.organisationId,
        location_id: locationOf(scope),
        zone_id: body.zoneId,
      })),
    )
    .execute();
}

const iso = (value: Date | string) => new Date(value).toISOString();
const isoOrNull = (value: Date | string | null) => (value ? iso(value) : null);

function toZone(row: Selectable<ZoneRow>): Zone {
  return {
    id: row.id,
    locationId: row.location_id,
    name: row.name,
    onlineBookable: row.online_bookable,
    priority: row.priority,
    overbookPct: row.overbook_pct,
    sortOrder: row.sort_order,
    bookingMode: row.booking_mode as Zone['bookingMode'],
    archived: row.archived_at !== null,
    version: row.version,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    archivedAt: isoOrNull(row.archived_at),
  };
}

function toTable(row: Selectable<TableRow>): Table {
  return {
    id: row.id,
    locationId: row.location_id,
    zoneId: row.zone_id,
    label: row.label,
    seats: row.seats,
    minParty: row.min_party,
    shape: row.shape as Table['shape'],
    priority: row.priority,
    onlineBookable: row.online_bookable,
    excluded: row.excluded,
    attributes: row.attributes as TableAttribute[],
    sortOrder: row.sort_order,
    archived: row.archived_at !== null,
    version: row.version,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    archivedAt: isoOrNull(row.archived_at),
  };
}

function toCombination(row: Selectable<CombinationRow>, tableIds: string[]): Combination {
  return {
    id: row.id,
    locationId: row.location_id,
    zoneId: row.zone_id,
    name: row.name,
    tableIds,
    seats: row.seats,
    minParty: row.min_party,
    priority: row.priority,
    onlineBookable: row.online_bookable,
    archived: row.archived_at !== null,
    version: row.version,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    archivedAt: isoOrNull(row.archived_at),
  };
}

function toBlock(row: Selectable<BlockRow>, zone: string): TableBlock {
  const from = toLocal(new Date(row.starts_at), zone);
  const until = toLocal(new Date(row.ends_at), zone);
  return {
    id: row.id,
    locationId: row.location_id,
    tableId: row.table_id,
    startsAt: iso(row.starts_at),
    endsAt: iso(row.ends_at),
    localFrom: { date: from.date, time: from.time },
    localUntil: { date: until.date, time: until.time },
    reason: row.reason as TableBlock['reason'],
    note: row.note,
    createdBy: row.created_by,
    version: row.version,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

export async function loadZones(
  trx: Transaction<DB>,
  locationId: string,
  options: { includeArchived: boolean },
): Promise<Zone[]> {
  let query = trx.selectFrom('zone').selectAll().where('location_id', '=', locationId);
  if (!options.includeArchived) query = query.where('archived_at', 'is', null);
  const rows = await query.orderBy('sort_order').orderBy('priority', 'desc').orderBy('id').execute();
  return rows.map(toZone);
}

export async function loadTables(
  trx: Transaction<DB>,
  locationId: string,
  options: { zoneId?: string; includeArchived: boolean },
): Promise<Table[]> {
  let query = trx.selectFrom('floor_table').selectAll().where('location_id', '=', locationId);
  if (options.zoneId) query = query.where('zone_id', '=', options.zoneId);
  if (!options.includeArchived) query = query.where('archived_at', 'is', null);
  const rows = await query.orderBy('zone_id').orderBy('sort_order').orderBy('label').orderBy('id').execute();
  return rows.map(toTable);
}

export async function loadCombinations(
  trx: Transaction<DB>,
  locationId: string,
  options: { zoneId?: string; includeArchived: boolean; ids?: string[] },
): Promise<Combination[]> {
  let query = trx.selectFrom('table_combination').selectAll().where('location_id', '=', locationId);
  if (options.zoneId) query = query.where('zone_id', '=', options.zoneId);
  if (!options.includeArchived) query = query.where('archived_at', 'is', null);
  if (options.ids) query = query.where('id', 'in', options.ids);
  const rows = await query.orderBy('zone_id').orderBy('priority', 'desc').orderBy('name').orderBy('id').execute();
  if (rows.length === 0) return [];
  const members = await trx
    .selectFrom('combination_table as m')
    .innerJoin('floor_table as t', 't.id', 'm.table_id')
    .select(['m.combination_id', 'm.table_id'])
    .where('m.location_id', '=', locationId)
    .where(
      'm.combination_id',
      'in',
      rows.map((row) => row.id),
    )
    .orderBy('t.sort_order')
    .orderBy('t.label')
    .orderBy('t.id')
    .execute();
  return rows.map((row) =>
    toCombination(
      row,
      members.filter((member) => member.combination_id === row.id).map((member) => member.table_id),
    ),
  );
}

export async function loadBlocks(
  trx: Transaction<DB>,
  locationId: string,
  zone: string,
  options: { from: Date; to?: Date; tableId?: string },
): Promise<TableBlock[]> {
  let query = trx
    .selectFrom('table_block')
    .selectAll()
    .where('location_id', '=', locationId)
    .where('ends_at', '>', options.from);
  if (options.to) query = query.where('starts_at', '<', options.to);
  if (options.tableId) query = query.where('table_id', '=', options.tableId);
  const rows = await query.orderBy('starts_at').orderBy('id').execute();
  return rows.map((row) => toBlock(row, zone));
}
