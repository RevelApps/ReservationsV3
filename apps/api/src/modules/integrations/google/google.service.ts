import { Inject, Injectable } from '@nestjs/common';
import {
  type GoogleIntegration,
  type GoogleLocationData,
  type GoogleState,
  type UpdateGoogleIntegrationRequest,
  googleLink,
  googleStatus,
} from '@guestit/contracts';
import { localDateAt } from '@guestit/backend';
import type { Selectable, Transaction } from 'kysely';
import { ApiError } from '../../../common/api-error';
import { Clock } from '../../../common/clock';
import { DATABASE } from '../../../database/database.module';
import type { Database } from '../../../database/database';
import type { DB, GoogleIntegration as GoogleRow } from '../../../database/db.generated';
import type { TenantContext } from '../../../database/tenant-context';
import { type AuditActor, AuditWriter } from '../../audit/audit-writer';
import { ScopedRepository } from '../../tenancy/scoped-repository';
import { googleEvidence, googleProblems } from './google-records';

type Row = Selectable<GoogleRow>;

const LOCATION_COLUMNS = {
  matchName: 'match_name',
  matchStreet: 'match_street',
  matchPostcode: 'match_postcode',
  matchLocality: 'match_locality',
  matchPhone: 'match_phone',
  mapsUrl: 'maps_url',
  placeId: 'place_id',
} as const satisfies Record<keyof GoogleLocationData, keyof Row>;

/**
 * Settings → Integrations → Google Reservations (block B33; GGL-001;
 * FEAT-009 phase 1, P1–P4, P12; ADR 0011; DR-96, DR-97). `settings.modify`
 * for everything here. The status is derived on every read from the live
 * facts (P3) and never stored; nothing is sent to Google in phase 1. The
 * location's row is created on the first save; until then its version is 0.
 * Every change is version-checked under the row lock and audited as
 * `google.<change>` (FEAT-009 § 6.7).
 */
@Injectable()
export class GoogleService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    super(database);
  }

  get(scope: TenantContext): Promise<GoogleIntegration> {
    return this.inScope(scope, (trx) => this.view(trx, scope));
  }

  update(scope: TenantContext, body: UpdateGoogleIntegrationRequest, actor: AuditActor): Promise<GoogleIntegration> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      await this.location(trx, scope);
      const before = await this.row(trx, location, true);
      if ((before?.version ?? 0) !== body.version) throw stale();
      const now = this.clock.now();
      const changes: Partial<Row> = {};
      const events: string[] = [];
      if (body.state !== undefined && body.state !== (before?.state ?? 'active')) {
        changes.state = body.state;
        events.push(stateEvent(body.state));
      }
      if (body.linkAdded === true && !before?.link_added_at) {
        changes.link_added_at = now as never;
        changes.link_added_by = staffId(actor);
        events.push('link_added');
      } else if (body.linkAdded === false && before?.link_added_at) {
        changes.link_added_at = null;
        changes.link_added_by = null;
        events.push('link_removed');
      }
      if (body.location) {
        let changed = false;
        for (const [field, column] of Object.entries(LOCATION_COLUMNS) as [keyof GoogleLocationData, keyof Row][]) {
          const value = body.location[field];
          if (value === undefined) continue;
          const next = value === null || value.trim() === '' ? null : value.trim();
          if (next !== (before?.[column] ?? null)) {
            (changes as Record<string, unknown>)[column] = next;
            changed = true;
          }
        }
        if (changed) events.push('location_updated');
      }
      if (events.length === 0) return this.view(trx, scope);
      const after = await this.save(trx, scope, before, { ...changes, updated_by: staffId(actor) });
      for (const event of events) await this.write(trx, scope, actor, event, after.id, before, after);
      return this.view(trx, scope);
    });
  }

  /** The link check now (DR-97 a): records when it ran and its result; the version moves with it. */
  check(scope: TenantContext, actor: AuditActor): Promise<GoogleIntegration> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      await this.location(trx, scope);
      const before = await this.row(trx, location, true);
      const problems = await googleProblems(trx, scope.organisationId, location);
      const after = await this.save(trx, scope, before, {
        last_check_at: this.clock.now() as never,
        last_check_ok: problems.length === 0,
      });
      await this.write(trx, scope, actor, 'link_checked', after.id, before, after);
      return this.view(trx, scope);
    });
  }

  private async view(trx: Transaction<DB>, scope: TenantContext): Promise<GoogleIntegration> {
    const location = await this.location(trx, scope);
    const row = await this.row(trx, location.id);
    const [problems, evidence] = await Promise.all([
      googleProblems(trx, scope.organisationId, location.id),
      googleEvidence(trx, location.id, localDateAt(this.clock.now(), location.timezone)),
    ]);
    const state = (row?.state as GoogleState | undefined) ?? 'active';
    return {
      locationId: location.id,
      state,
      status: googleStatus({
        state,
        problems,
        evidence: evidence.firstAt !== null,
        linkAdded: Boolean(row?.link_added_at),
      }),
      link: googleLink(process.env.PUBLIC_BOOKING_BASE_URL ?? '', location.public_slug),
      linkAddedAt: iso(row?.link_added_at),
      location: {
        matchName: row?.match_name ?? null,
        matchStreet: row?.match_street ?? null,
        matchPostcode: row?.match_postcode ?? null,
        matchLocality: row?.match_locality ?? null,
        matchPhone: row?.match_phone ?? null,
        mapsUrl: row?.maps_url ?? null,
        placeId: row?.place_id ?? null,
      },
      check: { ok: problems.length === 0, problems, checkedAt: iso(row?.last_check_at) },
      evidence,
      version: row?.version ?? 0,
    };
  }

  /** The caller's location; 404 when it is not in the caller's scope. */
  private async location(trx: Transaction<DB>, scope: TenantContext) {
    const row = await trx
      .selectFrom('location')
      .select(['id', 'timezone', 'public_slug'])
      .where(this.organisationFilter('location', scope))
      .where('id', '=', locationOf(scope))
      .executeTakeFirst();
    if (!row) throw ApiError.notFound();
    return row;
  }

  private async row(trx: Transaction<DB>, locationId: string, forUpdate = false): Promise<Row | undefined> {
    let query = trx.selectFrom('google_integration').selectAll().where('location_id', '=', locationId);
    if (forUpdate) query = query.forUpdate();
    return query.executeTakeFirst();
  }

  /**
   * Inserts the location's row or updates it with the version moved on. Two
   * first saves at once: the unique location key makes the loser fail, and
   * it is answered as a stale version.
   */
  private async save(trx: Transaction<DB>, scope: TenantContext, before: Row | undefined, changes: Partial<Row>) {
    const location = locationOf(scope);
    if (!before) {
      const inserted = await trx
        .insertInto('google_integration')
        .values({ organisation_id: scope.organisationId, location_id: location, ...(changes as object) })
        .onConflict((conflict) => conflict.column('location_id').doNothing())
        .returningAll()
        .executeTakeFirst();
      if (!inserted) throw stale();
      return inserted;
    }
    return trx
      .updateTable('google_integration')
      .set({ ...(changes as object), version: before.version + 1 })
      .where('id', '=', before.id)
      .where('location_id', '=', location)
      .returningAll()
      .executeTakeFirstOrThrow();
  }

  /** `google.<change>` with the row before and after; listing data of the business only, no guest data. */
  private async write(
    trx: Transaction<DB>,
    scope: TenantContext,
    actor: AuditActor,
    change: string,
    id: string,
    before: Row | undefined,
    after: Row,
  ): Promise<void> {
    await this.audit.tenant(
      trx,
      {
        organisationId: scope.organisationId,
        locationId: locationOf(scope),
        ...actor,
        action: `google.${change}`,
        entityType: 'google_integration',
        entityId: id,
        before: (before ?? null) as never,
        after: after as never,
      },
      this.clock.now(),
    );
  }
}

function stateEvent(state: GoogleState): string {
  return state === 'active' ? 'on' : state;
}

function iso(value: Date | string | null | undefined): string | null {
  return value ? new Date(value).toISOString() : null;
}

function stale(): ApiError {
  return ApiError.conflict('STALE_VERSION', 'The Google settings were changed by someone else; reload and try again.');
}

const staffId = (actor: AuditActor): string | null => (actor.actorType === 'staff' ? actor.actorId : null);

function locationOf(scope: TenantContext): string {
  if (!scope.locationId) throw new Error('route without :locationId');
  return scope.locationId;
}
