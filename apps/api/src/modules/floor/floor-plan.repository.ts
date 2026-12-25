import { Inject, Injectable } from '@nestjs/common';
import {
  FLOOR_PLAN_LIMITS,
  type FloorPlan,
  type FloorPlanPreview,
  type FloorPlanSet,
  type FloorPlanTable,
  type ReplaceFloorPlanRequest,
  type TillLayout,
} from '@guestit/contracts';
import { sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { type AuditActor, AuditWriter } from '../audit/audit-writer';
import { ScopedRepository } from '../tenancy/scoped-repository';
import { type Drawing, drawingFingerprint, drawingOf } from './till-drawing';

/**
 * The drawn floor plan of one location (FEAT-041; register DR-208). It is taken
 * over from the till as a whole and shown; it never changes a table, a zone or
 * a reservation. Saving repeats the preview inside its transaction and refuses
 * when the outcome is no longer the one the person saw.
 */
@Injectable()
export class FloorPlanRepository extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    super(database);
  }

  read(scope: TenantContext): Promise<FloorPlanSet> {
    return this.inScope(scope, async (trx) => {
      await this.known(trx, scope);
      return loadPlans(trx, locationOf(scope));
    });
  }

  preview(scope: TenantContext, layout: TillLayout): Promise<FloorPlanPreview> {
    checkSize(layout);
    return this.inScope(scope, async (trx) => {
      await this.known(trx, scope);
      const { drawing, current, fingerprint } = await outcome(trx, locationOf(scope), layout);
      return {
        plans: drawing.plans.map((plan) => ({
          name: plan.name,
          linked: plan.tables.length,
          objects: plan.objects.length,
          pictureLeftOut: plan.pictureLeftOut,
        })),
        linked: drawing.linked,
        tillOnly: drawing.tillOnly,
        bookOnly: drawing.bookOnly,
        replaces: current.length > 0,
        fingerprint,
      };
    });
  }

  replace(scope: TenantContext, body: ReplaceFloorPlanRequest, actor: AuditActor): Promise<FloorPlanSet> {
    checkSize(body.layout);
    return this.inScope(scope, async (trx) => {
      await this.known(trx, scope);
      const location = locationOf(scope);
      // Two people saving at once: the second waits, and then finds another drawing than they saw.
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`floor_plan:${location}`}))`.execute(trx);
      const { drawing, current, fingerprint } = await outcome(trx, location, body.layout);
      if (fingerprint !== body.fingerprint) {
        throw ApiError.conflict(
          'FLOOR_PLAN_CHANGED',
          'The tables or the drawing changed since the overview; look at the overview again.',
        );
      }
      if (drawing.linked.length === 0) throw ApiError.validation([{ field: 'layout', code: 'no_table_linked' }]);
      const now = this.clock.now();
      const own = { organisation_id: scope.organisationId, location_id: location };
      await trx.deleteFrom('floor_plan').where('location_id', '=', location).execute();
      for (const [position, plan] of drawing.plans.entries()) {
        const { id } = await trx
          .insertInto('floor_plan')
          .values({
            ...own,
            name: plan.name,
            sort_order: position,
            background_colour: plan.backgroundColour,
            created_at: now,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        if (plan.tables.length > 0) {
          await trx
            .insertInto('floor_plan_table')
            .values(
              plan.tables.map((table) => ({
                ...own,
                ...boxColumns(table),
                plan_id: id,
                table_id: table.tableId,
                shape: table.shape,
                turned: table.turned,
              })),
            )
            .execute();
        }
        if (plan.objects.length > 0) {
          await trx
            .insertInto('floor_plan_object')
            .values(
              plan.objects.map((object, index) => ({
                ...own,
                ...boxColumns(object),
                plan_id: id,
                sort_order: index,
                till_shape: object.shape,
                till_backdrop: object.backdrop,
                quarter_turns: object.turn,
                label: object.label,
              })),
            )
            .execute();
        }
      }
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          locationId: location,
          ...actor,
          action: 'floor.plan_replaced',
          entityType: 'location',
          entityId: location,
          before: { plans: current.length },
          after: summary(drawing),
        },
        now,
      );
      return loadPlans(trx, location);
    });
  }

  private async known(trx: Transaction<DB>, scope: TenantContext): Promise<void> {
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
  // The guard put :locationId into the scope after checking it is a UUID.
  if (!scope.locationId) throw new Error('route without :locationId');
  return scope.locationId;
}

/** The contract limits each floor; together they have one limit too. */
function checkSize(layout: TillLayout): void {
  const objects = layout.reduce((sum, floor) => sum + floor.LayoutObjects.length, 0);
  if (objects > FLOOR_PLAN_LIMITS.objects) throw ApiError.validation([{ field: 'layout', code: 'too_many_objects' }]);
}

const summary = (drawing: Drawing) => ({
  plans: drawing.plans.map((plan) => plan.name),
  linked: drawing.linked.length,
  tillOnly: drawing.tillOnly.length,
  bookOnly: drawing.bookOnly.length,
});

const boxColumns = (box: Pick<FloorPlanTable, 'left' | 'top' | 'width' | 'height'>) => ({
  board_left: box.left,
  board_top: box.top,
  board_width: box.width,
  board_height: box.height,
});

const boxOf = (row: { board_left: number; board_top: number; board_width: number; board_height: number }) => ({
  left: row.board_left,
  top: row.board_top,
  width: row.board_width,
  height: row.board_height,
});

const liveTables = (trx: Transaction<DB>, location: string) =>
  trx
    .selectFrom('floor_table')
    .select(['id', 'label'])
    .where('location_id', '=', location)
    .where('archived_at', 'is', null)
    .orderBy('label')
    .orderBy('id')
    .execute();

async function outcome(trx: Transaction<DB>, location: string, layout: TillLayout) {
  const tables = await liveTables(trx, location);
  const current = await trx.selectFrom('floor_plan').select('id').where('location_id', '=', location).execute();
  const drawing = drawingOf(layout, tables);
  return {
    drawing,
    current,
    fingerprint: drawingFingerprint(
      drawing,
      current.map((plan) => plan.id),
    ),
  };
}

async function loadPlans(trx: Transaction<DB>, location: string): Promise<FloorPlanSet> {
  const plans = await trx
    .selectFrom('floor_plan')
    .selectAll()
    .where('location_id', '=', location)
    .orderBy('sort_order')
    .orderBy('id')
    .execute();
  if (plans.length === 0) return { locationId: location, plans: [], unplacedTableIds: [], importedAt: null };
  const places = await trx
    .selectFrom('floor_plan_table')
    .selectAll()
    .where('location_id', '=', location)
    .orderBy('board_top')
    .orderBy('board_left')
    .orderBy('table_id')
    .execute();
  const objects = await trx
    .selectFrom('floor_plan_object')
    .selectAll()
    .where('location_id', '=', location)
    .orderBy('sort_order')
    .execute();
  const live = new Set((await liveTables(trx, location)).map((table) => table.id));
  const placed = new Set(places.map((place) => place.table_id));
  return {
    locationId: location,
    plans: plans.map((plan): FloorPlan => ({
      id: plan.id,
      name: plan.name,
      sortOrder: plan.sort_order,
      backgroundColour: plan.background_colour,
      // An archived table keeps its place for when it comes back, but it is not on the floor now.
      tables: places
        .filter((place) => place.plan_id === plan.id && live.has(place.table_id))
        .map((place) => ({
          tableId: place.table_id,
          ...boxOf(place),
          shape: place.shape as FloorPlanTable['shape'],
          turned: place.turned,
        })),
      objects: objects
        .filter((object) => object.plan_id === plan.id)
        .map((object) => ({
          ...boxOf(object),
          shape: object.till_shape,
          backdrop: object.till_backdrop,
          turn: object.quarter_turns,
          label: object.label,
        })),
    })),
    unplacedTableIds: [...live].filter((id) => !placed.has(id)),
    importedAt: new Date(plans[0]!.created_at).toISOString(),
  };
}
