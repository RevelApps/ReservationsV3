import { Inject, Injectable } from '@nestjs/common';
import { EmbedDomain, type WidgetEmbed } from '@guestit/contracts';
import { sql } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { TenantContext } from '../../database/tenant-context';
import { type AuditActor, AuditWriter } from '../audit/audit-writer';
import { ScopedRepository } from '../tenancy/scoped-repository';
import { ownLocation } from './widget-assets.service';

/**
 * The hosts that may embed a location's booking widget (FEAT-021 part (b);
 * register DR-146, DR-158; replaces DR-108 a for listed hosts). Not part of
 * the draft: a saved list applies at once. Version-checked and audited.
 */
@Injectable()
export class WidgetEmbedService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    super(database);
  }

  get(scope: TenantContext): Promise<WidgetEmbed> {
    return this.inScope(scope, async (trx) => {
      await ownLocation(trx, scope);
      return this.read(trx, scope);
    });
  }

  save(scope: TenantContext, version: number, domains: string[], actor: AuditActor): Promise<WidgetEmbed> {
    return this.inScope(scope, async (trx) => {
      await ownLocation(trx, scope);
      const { rows } = await sql<{ domains: string[]; version: number }>`
        SELECT domains, version FROM widget_embed
         WHERE location_id = ${locationOf(scope)}::uuid AND organisation_id = ${scope.organisationId}::uuid
         FOR UPDATE`.execute(trx);
      const current = rows[0];
      if ((current?.version ?? 0) !== version) {
        throw ApiError.conflict('STALE_VERSION', 'The list was changed by someone else; reload and try again.');
      }
      const now = this.clock.now();
      if (current) {
        await trx
          .updateTable('widget_embed')
          .set({ domains, version: current.version + 1, updated_at: now, updated_by: actor.actorId ?? null })
          .where('location_id', '=', locationOf(scope))
          .where('organisation_id', '=', scope.organisationId)
          .execute();
      } else {
        await trx
          .insertInto('widget_embed')
          .values({
            organisation_id: scope.organisationId,
            location_id: locationOf(scope),
            domains,
            updated_at: now,
            updated_by: actor.actorId ?? null,
          })
          .execute();
      }
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          locationId: locationOf(scope),
          ...actor,
          action: 'widget.embed_domains_changed',
          entityType: 'widget_embed',
          entityId: locationOf(scope),
          before: { domains: current?.domains ?? [] },
          after: { domains },
        },
        now,
      );
      return this.read(trx, scope);
    });
  }

  /**
   * The CSP frame-ancestors sources of /embed/<slug> (DR-158): the listed
   * hosts (each checked again), or 'none'.
   */
  async frameAncestors(scope: TenantContext): Promise<string> {
    const domains = await this.inScope(scope, async (trx) => (await this.read(trx, scope)).domains);
    const safe = domains.filter((domain) => EmbedDomain.safeParse(domain).success);
    return safe.length ? safe.join(' ') : "'none'";
  }

  private async read(trx: Parameters<Parameters<WidgetEmbedService['inScope']>[1]>[0], scope: TenantContext) {
    const [row, location] = await Promise.all([
      trx
        .selectFrom('widget_embed')
        .select(['domains', 'version'])
        .where('location_id', '=', locationOf(scope))
        .where('organisation_id', '=', scope.organisationId)
        .executeTakeFirst(),
      trx
        .selectFrom('location')
        .select('public_slug')
        .where('id', '=', locationOf(scope))
        .where('organisation_id', '=', scope.organisationId)
        .executeTakeFirstOrThrow(),
    ]);
    return {
      domains: row?.domains ?? [],
      version: row?.version ?? 0,
      slug: location.public_slug,
      baseUrl: (process.env.PUBLIC_BOOKING_BASE_URL ?? '').replace(/\/+$/, ''),
    };
  }
}

function locationOf(scope: TenantContext): string {
  if (!scope.locationId) throw new Error('widget embedding needs a location scope');
  return scope.locationId;
}
