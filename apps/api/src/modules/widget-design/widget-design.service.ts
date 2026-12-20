import { Inject, Injectable } from '@nestjs/common';
import {
  designAssetIds,
  type Locale,
  storableWidgetDesign,
  type WidgetDesign,
  type WidgetDesignState,
  type WidgetEmailPreview,
} from '@guestit/contracts';
import { effectiveTemplate, emailLayout, longDate, renderMessage } from '@guestit/backend';
import { sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { type AuditActor, AuditWriter } from '../audit/audit-writer';
import { ScopedRepository } from '../tenancy/scoped-repository';
import { WidgetAssetsService } from './widget-assets.service';
import { canonical, parseDesign, startingDesign } from './widget-design-records';

interface Row {
  status: string;
  design: unknown;
  version: number;
  updated_at: Date;
  published_at: Date | null;
  published_by_name: string | null;
}

/**
 * The booking widget design of a location (FEAT-021; register DR-146,
 * DR-157): the editor saves a draft automatically; Publish makes the draft
 * what guests see; Restore puts the published design back into the draft.
 * Every write is version-checked against the draft (409 STALE_VERSION) and
 * audited; publish and restore record the design before and after (AC-8).
 */
@Injectable()
export class WidgetDesignService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(WidgetAssetsService) private readonly assets: WidgetAssetsService,
  ) {
    super(database);
  }

  get(scope: TenantContext): Promise<WidgetDesignState> {
    return this.inScope(scope, (trx) => this.state(trx, scope));
  }

  saveDraft(
    scope: TenantContext,
    version: number,
    design: WidgetDesign,
    actor: AuditActor,
  ): Promise<WidgetDesignState> {
    return this.inScope(scope, async (trx) => {
      const rows = await this.rows(trx, scope);
      this.check(rows.draft, version);
      // Part (b): only this location's images, and none the virus check refused (422 WIDGET_IMAGE_UNKNOWN).
      await this.assets.checkUsable(trx, scope, designAssetIds(design));
      await this.writeDraft(trx, scope, rows.draft, design, actor);
      await this.record(trx, scope, actor, 'widget.draft_saved', { version: version + 1 });
      return this.state(trx, scope);
    });
  }

  publish(scope: TenantContext, version: number, actor: AuditActor): Promise<WidgetDesignState> {
    return this.inScope(scope, async (trx) => {
      const rows = await this.rows(trx, scope);
      this.check(rows.draft, version);
      const { draft, published } = await this.designs(trx, scope, rows);
      const now = this.clock.now();
      await trx
        .insertInto('widget_design')
        .values({
          organisation_id: scope.organisationId,
          location_id: locationOf(scope),
          status: 'published',
          design: JSON.stringify(storableWidgetDesign(draft)),
          updated_at: now,
          updated_by: actor.actorId ?? null,
          published_at: now,
          published_by: actor.actorId ?? null,
        })
        .onConflict((oc) =>
          oc.columns(['location_id', 'status']).doUpdateSet({
            design: JSON.stringify(storableWidgetDesign(draft)),
            version: sql`widget_design.version + 1`,
            updated_at: now,
            updated_by: actor.actorId ?? null,
            published_at: now,
            published_by: actor.actorId ?? null,
          }),
        )
        .execute();
      // The draft's version moves too, so a second editor's stale Publish is refused.
      await this.writeDraft(trx, scope, rows.draft, draft, actor);
      await this.record(trx, scope, actor, 'widget.published', { design: draft }, { design: published });
      return this.state(trx, scope);
    });
  }

  restore(scope: TenantContext, version: number, actor: AuditActor): Promise<WidgetDesignState> {
    return this.inScope(scope, async (trx) => {
      const rows = await this.rows(trx, scope);
      this.check(rows.draft, version);
      const { draft, published } = await this.designs(trx, scope, rows);
      await this.writeDraft(trx, scope, rows.draft, published, actor);
      await this.record(trx, scope, actor, 'widget.restored', { design: published }, { design: draft });
      return this.state(trx, scope);
    });
  }

  /**
   * FEAT-022: the confirmation e-mail of the saved draft, made by the same
   * renderer and layout as a sent one, with sample booking details a week
   * from now. Draft images show through the staff route once clean. Nothing
   * is sent and no link works (the buttons point at an example address).
   */
  emailPreview(scope: TenantContext, language: Locale): Promise<WidgetEmailPreview> {
    return this.inScope(scope, async (trx) => {
      const rows = await this.rows(trx, scope, false);
      const { draft } = await this.designs(trx, scope, rows);
      const clean = await this.assets.cleanIds(trx, scope, designAssetIds(draft));
      const location = await trx
        .selectFrom('location')
        .select(['name', 'timezone'])
        .where('organisation_id', '=', scope.organisationId)
        .where('id', '=', locationOf(scope))
        .executeTakeFirstOrThrow();
      const text = await effectiveTemplate(trx, scope.organisationId, locationOf(scope), 'confirmation', language);
      const base = (process.env.PUBLIC_BOOKING_BASE_URL || 'https://book.guestit.nl').replace(/\/+$/, '');
      const link = `${base}/manage/preview`;
      const content = `/api/orgs/${scope.organisationId}/locations/${locationOf(scope)}/widget-assets`;
      const layout = emailLayout({
        design: draft,
        locale: language,
        template: 'confirmation',
        imageUrl: (id) => (clean.has(id) ? `${content}/${id}/content` : ''),
        manageLink: link,
      });
      // An image still being checked (or refused) is left out, as in a sent e-mail.
      if (layout.logo && !layout.logo.url) layout.logo = null;
      if (layout.promotion && !layout.promotion.photoUrl) layout.promotion.photoUrl = null;
      const week = new Date(this.clock.now().getTime() + 7 * 24 * 3_600_000);
      const rendered = renderMessage(
        language,
        text,
        {
          name: SAMPLE_NAME[language],
          party: '2',
          date: longDate(week, location.timezone, language),
          time: '19:00',
          restaurant: location.name,
          type: '',
          experience: '',
          link,
        },
        layout,
      );
      return { subject: rendered.subject, html: rendered.html };
    });
  }

  private check(draft: Row | undefined, version: number): void {
    if ((draft?.version ?? 0) !== version) {
      throw ApiError.conflict('STALE_VERSION', 'The widget design was changed by someone else; reload and try again.');
    }
  }

  private async writeDraft(
    trx: Transaction<DB>,
    scope: TenantContext,
    current: Row | undefined,
    design: WidgetDesign,
    actor: AuditActor,
  ): Promise<void> {
    const now = this.clock.now();
    if (!current) {
      await trx
        .insertInto('widget_design')
        .values({
          organisation_id: scope.organisationId,
          location_id: locationOf(scope),
          status: 'draft',
          design: JSON.stringify(storableWidgetDesign(design)),
          updated_at: now,
          updated_by: actor.actorId ?? null,
        })
        .execute();
      return;
    }
    const updated = await trx
      .updateTable('widget_design')
      .set({
        design: JSON.stringify(storableWidgetDesign(design)),
        version: current.version + 1,
        updated_at: now,
        updated_by: actor.actorId ?? null,
      })
      .where('location_id', '=', locationOf(scope))
      .where('status', '=', 'draft')
      .where('version', '=', current.version)
      .executeTakeFirst();
    if (Number(updated.numUpdatedRows) !== 1) this.check(undefined, -1);
  }

  private async rows(
    trx: Transaction<DB>,
    scope: TenantContext,
    lock = true,
  ): Promise<{ draft?: Row; published?: Row }> {
    // The second lock: a location of another organisation is unknown (404), whatever the path says.
    const location = await trx
      .selectFrom('location')
      .select('id')
      .where('organisation_id', '=', scope.organisationId)
      .where('id', '=', locationOf(scope))
      .executeTakeFirst();
    if (!location) throw ApiError.notFound();
    const { rows } = await sql<Row>`
      SELECT w.status, w.design, w.version, w.updated_at, w.published_at, u.name AS published_by_name
        FROM widget_design w
        LEFT JOIN user_ u ON u.id = w.published_by
       WHERE w.location_id = ${locationOf(scope)}::uuid
         AND w.organisation_id = ${scope.organisationId}::uuid
       ${lock ? sql`FOR UPDATE OF w` : sql``}`.execute(trx);
    return {
      draft: rows.find((r) => r.status === 'draft'),
      published: rows.find((r) => r.status === 'published'),
    };
  }

  private async designs(
    trx: Transaction<DB>,
    scope: TenantContext,
    rows: { draft?: Row; published?: Row },
  ): Promise<{ draft: WidgetDesign; published: WidgetDesign }> {
    const start = await startingDesign(trx, scope.organisationId, locationOf(scope));
    const published = (rows.published && parseDesign(rows.published.design)) || start;
    const draft = (rows.draft && parseDesign(rows.draft.design)) || published;
    return { draft, published };
  }

  private async state(trx: Transaction<DB>, scope: TenantContext): Promise<WidgetDesignState> {
    const rows = await this.rows(trx, scope, false);
    const { draft, published } = await this.designs(trx, scope, rows);
    return {
      draft,
      published,
      everPublished: rows.published !== undefined,
      // Compared as stored: a value an earlier build stored empty is not a change (Codex).
      changed: canonical(storableWidgetDesign(draft)) !== canonical(storableWidgetDesign(published)),
      version: rows.draft?.version ?? 0,
      draftSavedAt: rows.draft ? new Date(rows.draft.updated_at).toISOString() : null,
      publishedAt: rows.published?.published_at ? new Date(rows.published.published_at).toISOString() : null,
      publishedBy: rows.published?.published_by_name ?? null,
    };
  }

  private record(
    trx: Transaction<DB>,
    scope: TenantContext,
    actor: AuditActor,
    action: string,
    after: Record<string, unknown>,
    before?: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.tenant(
      trx,
      {
        organisationId: scope.organisationId,
        locationId: locationOf(scope),
        ...actor,
        action,
        entityType: 'widget_design',
        entityId: locationOf(scope),
        after,
        ...(before ? { before } : {}),
      },
      this.clock.now(),
    );
  }
}

const SAMPLE_NAME: Record<Locale, string> = {
  nl: 'Sanne de Vries',
  en: 'Emma Taylor',
  de: 'Lena Schmidt',
  fr: 'Camille Martin',
};

function locationOf(scope: TenantContext): string {
  if (!scope.locationId) throw new Error('route without :locationId');
  return scope.locationId;
}
