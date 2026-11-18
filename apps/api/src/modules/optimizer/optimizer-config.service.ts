import { Inject, Injectable } from '@nestjs/common';
import {
  AVAILABLE_COMPONENTS,
  COMPONENT_DIRECTION,
  DEFAULT_CUTOFF_MINUTES,
  DEFAULT_WEIGHTS,
  type LocationOptimizerConfig,
  type OptimizerWeights,
  type OrganisationOptimizerConfig,
  ScoreComponentKey,
  type UpdateLocationOptimizerConfigRequest,
  type UpdateOrganisationOptimizerConfigRequest,
} from '@guestit/contracts';
import type { Transaction } from 'kysely';
import { ApiError, type ErrorDetail } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { type AuditActor, AuditWriter } from '../audit/audit-writer';
import { ScopedRepository } from '../tenancy/scoped-repository';

/**
 * The optimizer's configuration (block B19; OPT-011; register DR-85): the
 * organisation's defaults (HQ) and a location's explicit overrides, in the
 * inheritance pattern of block B22a (a null override = from HQ; values are
 * never copied). Weights are overridden as one set. Advice is the only mode
 * (decision B11), so there is nothing to switch. A weight above 0 for a
 * component computed only from block B21 is refused: it would change nothing
 * and suggest it does.
 */

export interface EffectiveOptimizerConfig {
  weights: OptimizerWeights;
  cutoffMinutes: number;
}

const COMPONENTS = ScoreComponentKey.options.map((key) => ({
  key,
  direction: COMPONENT_DIRECTION[key],
  available: AVAILABLE_COMPONENTS.includes(key),
}));

@Injectable()
export class OptimizerConfigService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    super(database);
  }

  getOrganisation(scope: TenantContext): Promise<OrganisationOptimizerConfig> {
    return this.inScope(scope, async (trx) => {
      await this.organisation(trx, scope);
      return organisationDto(scope.organisationId, await loadOrganisationRow(trx, scope.organisationId));
    });
  }

  updateOrganisation(
    scope: TenantContext,
    body: UpdateOrganisationOptimizerConfigRequest,
    actor: AuditActor,
  ): Promise<OrganisationOptimizerConfig> {
    checkWeights(body.weights, 'weights');
    return this.inScope(scope, async (trx) => {
      await this.organisation(trx, scope);
      const current = await trx
        .selectFrom('organisation_optimizer_config')
        .select('version')
        .where('organisation_id', '=', scope.organisationId)
        .forUpdate()
        .executeTakeFirst();
      if ((current?.version ?? 0) !== body.version) throw stale();
      const before = organisationDto(scope.organisationId, await loadOrganisationRow(trx, scope.organisationId));
      const columns = {
        weights: JSON.stringify(body.weights),
        cutoff_minutes: body.cutoffMinutes,
        updated_by: actor.actorId,
      };
      if (current) {
        await trx
          .updateTable('organisation_optimizer_config')
          .set((eb) => ({ ...columns, version: eb('version', '+', 1) }))
          .where('organisation_id', '=', scope.organisationId)
          .execute();
      } else {
        await trx
          .insertInto('organisation_optimizer_config')
          .values({ organisation_id: scope.organisationId, ...columns })
          .execute();
      }
      const after = organisationDto(scope.organisationId, await loadOrganisationRow(trx, scope.organisationId));
      await this.record(trx, scope, null, actor, 'organisation', scope.organisationId, before, after);
      return after;
    });
  }

  getLocation(scope: TenantContext): Promise<LocationOptimizerConfig> {
    return this.inScope(scope, async (trx) => {
      await this.location(trx, scope);
      return loadLocationConfig(trx, scope.organisationId, locationOf(scope));
    });
  }

  updateLocation(
    scope: TenantContext,
    body: UpdateLocationOptimizerConfigRequest,
    actor: AuditActor,
  ): Promise<LocationOptimizerConfig> {
    if (body.overrides.weights) checkWeights(body.overrides.weights, 'overrides.weights');
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      await this.location(trx, scope);
      const current = await trx
        .selectFrom('location_optimizer_config')
        .select('version')
        .where('location_id', '=', location)
        .forUpdate()
        .executeTakeFirst();
      if ((current?.version ?? 0) !== body.version) throw stale();
      const before = await loadLocationConfig(trx, scope.organisationId, location);
      const columns = {
        weights: body.overrides.weights ? JSON.stringify(body.overrides.weights) : null,
        cutoff_minutes: body.overrides.cutoffMinutes,
        updated_by: actor.actorId,
      };
      if (current) {
        await trx
          .updateTable('location_optimizer_config')
          .set((eb) => ({ ...columns, version: eb('version', '+', 1) }))
          .where('location_id', '=', location)
          .execute();
      } else {
        await trx
          .insertInto('location_optimizer_config')
          .values({ organisation_id: scope.organisationId, location_id: location, ...columns })
          .execute();
      }
      const after = await loadLocationConfig(trx, scope.organisationId, location);
      await this.record(trx, scope, location, actor, 'location', location, before, after);
      return after;
    });
  }

  private record(
    trx: Transaction<DB>,
    scope: TenantContext,
    locationId: string | null,
    actor: AuditActor,
    entityType: string,
    entityId: string,
    before: object,
    after: object,
  ): Promise<void> {
    const strip = ({ components: _components, ...rest }: Record<string, unknown>) => rest;
    return this.audit.tenant(
      trx,
      {
        organisationId: scope.organisationId,
        locationId,
        ...actor,
        action: 'optimizer.configure',
        entityType,
        entityId,
        before: strip(before as Record<string, unknown>),
        after: strip(after as Record<string, unknown>),
      },
      this.clock.now(),
    );
  }

  private async organisation(trx: Transaction<DB>, scope: TenantContext): Promise<void> {
    const row = await trx
      .selectFrom('organisation')
      .select('id')
      .where('id', '=', scope.organisationId)
      .executeTakeFirst();
    if (!row) throw ApiError.notFound();
  }

  private async location(trx: Transaction<DB>, scope: TenantContext): Promise<void> {
    const row = await trx
      .selectFrom('location')
      .select('id')
      .where(this.organisationFilter('location', scope))
      .where('id', '=', locationOf(scope))
      .executeTakeFirst();
    if (!row) throw ApiError.notFound();
  }
}

/** The effective weights and cutoff of a location, read in the caller's transaction (the planner uses it). */
export async function effectiveConfig(
  trx: Transaction<DB>,
  organisationId: string,
  locationId: string,
): Promise<EffectiveOptimizerConfig> {
  const config = await loadLocationConfig(trx, organisationId, locationId);
  return { weights: config.weights.value, cutoffMinutes: config.cutoffMinutes.value };
}

async function loadLocationConfig(
  trx: Transaction<DB>,
  organisationId: string,
  locationId: string,
): Promise<LocationOptimizerConfig> {
  const [organisation, local] = await Promise.all([
    loadOrganisationRow(trx, organisationId),
    trx
      .selectFrom('location_optimizer_config')
      .select(['weights', 'cutoff_minutes', 'version'])
      .where('location_id', '=', locationId)
      .executeTakeFirst(),
  ]);
  const hq = organisationDto(organisationId, organisation);
  const localWeights = local?.weights ? weightsOf(local.weights) : null;
  const localCutoff = local?.cutoff_minutes ?? null;
  return {
    locationId,
    weights: {
      value: localWeights ?? hq.weights,
      source: localWeights ? 'location' : 'organisation',
      organisation: hq.weights,
    },
    cutoffMinutes: {
      value: localCutoff ?? hq.cutoffMinutes,
      source: localCutoff !== null ? 'location' : 'organisation',
      organisation: hq.cutoffMinutes,
    },
    mode: 'advice',
    components: COMPONENTS,
    version: local?.version ?? 0,
  };
}

type OrganisationRow = { weights: unknown; cutoff_minutes: number; version: number } | undefined;

function loadOrganisationRow(trx: Transaction<DB>, organisationId: string): Promise<OrganisationRow> {
  return trx
    .selectFrom('organisation_optimizer_config')
    .select(['weights', 'cutoff_minutes', 'version'])
    .where('organisation_id', '=', organisationId)
    .executeTakeFirst();
}

function organisationDto(organisationId: string, row: OrganisationRow): OrganisationOptimizerConfig {
  return {
    organisationId,
    weights: row ? weightsOf(row.weights) : { ...DEFAULT_WEIGHTS },
    cutoffMinutes: row?.cutoff_minutes ?? DEFAULT_CUTOFF_MINUTES,
    mode: 'advice',
    components: COMPONENTS,
    version: row?.version ?? 0,
  };
}

/** Stored weights, every component named; one missing (an older row) falls back to its default. */
function weightsOf(stored: unknown): OptimizerWeights {
  const value = (typeof stored === 'string' ? JSON.parse(stored) : stored) as Partial<OptimizerWeights>;
  return Object.fromEntries(
    ScoreComponentKey.options.map((key) => [key, typeof value[key] === 'number' ? value[key] : DEFAULT_WEIGHTS[key]]),
  ) as OptimizerWeights;
}

function checkWeights(weights: OptimizerWeights, field: string): void {
  const details: ErrorDetail[] = ScoreComponentKey.options
    .filter((key) => !AVAILABLE_COMPONENTS.includes(key) && weights[key] > 0)
    .map((key) => ({ field: `${field}.${key}`, code: 'component_unavailable' }));
  if (details.length > 0) throw ApiError.validation(details);
}

function stale(): ApiError {
  return ApiError.conflict('STALE_VERSION', 'The configuration was changed by someone else; reload and try again.');
}

function locationOf(scope: TenantContext): string {
  if (!scope.locationId) throw new Error('route without :locationId');
  return scope.locationId;
}
