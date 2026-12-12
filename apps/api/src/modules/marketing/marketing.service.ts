import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type ArchiveMarketingAudienceRequest,
  type CreateMarketingAudienceRequest,
  type CreateMarketingCampaignRequest,
  type Locale,
  MARKETING_LIMITS,
  type MarketingAudience,
  type MarketingAudienceFilters,
  type MarketingAudienceList,
  type MarketingAudiencePreview,
  type MarketingCampaign,
  type MarketingCampaignList,
  MarketingContentByLanguage,
  type MarketingCta,
  type MarketingLeftOutReason,
  MarketingLeftOutReason as LeftOutReasons,
  type MarketingPreview,
  type MarketingResults,
  type MarketingScheduleRequest,
  type MarketingTestQueued,
  type MarketingTestRequest,
  type MarketingVersionRequest,
  type UpdateMarketingAudienceRequest,
  type UpdateMarketingCampaignRequest,
} from '@guestit/contracts';
import {
  campaignImageUrl,
  campaignTarget,
  contentFor,
  countAudience,
  emailLayout,
  locationGuests,
  marketingSettings,
  NotificationPlanner,
  parseCta,
  parseFilters,
  publicImageUrl,
  publishedEmailDesign,
  renderCampaign,
  resolveLocal,
  selectSender,
} from '@guestit/backend';
import { type Selectable, sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type {
  DB,
  MarketingAudience as AudienceRow,
  MarketingCampaign as CampaignRow,
} from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { type AuditActor, AuditWriter } from '../audit/audit-writer';
import { PermissionChecker } from '../tenancy/access';
import { ScopedRepository } from '../tenancy/scoped-repository';
import { WidgetAssetsService } from '../widget-design/widget-assets.service';
import { MARKETING_FROM, type MarketingSenderConfig } from './marketing.config';

type LocationScope = { organisationId: string; locationId: string };

/** The preview's links lead nowhere real; the page needs http(s) addresses to show the button and the link. */
const PREVIEW_BASE = 'https://book.guestit.nl';

/**
 * Marketing campaigns of a location (FEAT-026 P1; registers DR-165, DR-166,
 * DR-175): audiences, drafts, the rendered preview, a test send, scheduling,
 * approval, cancelling and the results. The rules:
 * - consent is never a filter: only guests whose latest marketing consent is
 *   "yes" (or soft opt-in, while on) are reachable, and the count says so;
 * - a campaign is written as plain text and rendered into the fixed layout,
 *   so no HTML from users reaches a guest;
 * - sending happens in the worker, through the one notification path; a
 *   campaign never touches a reservation;
 * - every change is authorised, idempotent (Idempotency-Key), audited without
 *   any text or address, and version-checked.
 */
@Injectable()
export class MarketingService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(PermissionChecker) private readonly permissions: PermissionChecker,
    @Inject(NotificationPlanner) private readonly notifications: NotificationPlanner,
    @Inject(WidgetAssetsService) private readonly assets: WidgetAssetsService,
    @Inject(MARKETING_FROM) private readonly sender: MarketingSenderConfig,
  ) {
    super(database);
  }

  // ── Audiences ─────────────────────────────────────────────────────────────

  listAudiences(scope: TenantContext): Promise<MarketingAudienceList> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const rows = await trx
        .selectFrom('marketing_audience')
        .selectAll()
        .where('organisation_id', '=', scope.organisationId)
        .where('location_id', '=', location)
        .where('archived_at', 'is', null)
        .orderBy('created_at', 'desc')
        .execute();
      return { items: rows.map(toAudience) };
    });
  }

  createAudience(
    scope: TenantContext,
    body: CreateMarketingAudienceRequest,
    actor: AuditActor,
  ): Promise<MarketingAudience> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`marketing-audiences:${location}`}))`.execute(trx);
      const count = await trx
        .selectFrom('marketing_audience')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .where('location_id', '=', location)
        .where('archived_at', 'is', null)
        .executeTakeFirstOrThrow();
      if (Number(count.n) >= MARKETING_LIMITS.audiencesPerLocation) {
        throw ApiError.conflict('MARKETING_AUDIENCE_LIMIT', 'A location can keep at most 100 audiences.');
      }
      const now = this.clock.now();
      const row = await trx
        .insertInto('marketing_audience')
        .values({
          organisation_id: scope.organisationId,
          location_id: location,
          name: body.name,
          filters: JSON.stringify(body.filters),
          created_at: now,
          updated_at: now,
          created_by: actor.actorId,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      const audience = toAudience(row);
      await this.write(trx, scope, actor, 'marketing_audience.create', 'marketing_audience', row.id, null, audience);
      return audience;
    });
  }

  updateAudience(
    scope: TenantContext,
    id: string,
    body: UpdateMarketingAudienceRequest,
    actor: AuditActor,
  ): Promise<MarketingAudience> {
    return this.inScope(scope, async (trx) => {
      const before = toAudience(await this.audienceRow(trx, scope, id, true));
      if (before.version !== body.version) throw stale('audience');
      const row = await trx
        .updateTable('marketing_audience')
        .set((eb) => ({
          name: body.name,
          filters: JSON.stringify(body.filters),
          updated_at: this.clock.now(),
          version: eb('version', '+', 1),
        }))
        .where('location_id', '=', locationOf(scope))
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
      const after = toAudience(row);
      await this.write(trx, scope, actor, 'marketing_audience.update', 'marketing_audience', id, before, after);
      return after;
    });
  }

  archiveAudience(
    scope: TenantContext,
    id: string,
    body: ArchiveMarketingAudienceRequest,
    actor: AuditActor,
  ): Promise<MarketingAudience> {
    return this.inScope(scope, async (trx) => {
      const before = toAudience(await this.audienceRow(trx, scope, id, true));
      if (before.version !== body.version) throw stale('audience');
      const now = this.clock.now();
      const row = await trx
        .updateTable('marketing_audience')
        .set((eb) => ({ archived_at: now, updated_at: now, version: eb('version', '+', 1) }))
        .where('location_id', '=', locationOf(scope))
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
      const after = toAudience(row);
      await this.write(trx, scope, actor, 'marketing_audience.archive', 'marketing_audience', id, before, after);
      return after;
    });
  }

  /** The live count (FEAT-026 § 4): matched, reachable and why the rest is left out. Changes nothing. */
  previewAudience(scope: TenantContext, filters: MarketingAudienceFilters): Promise<MarketingAudiencePreview> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      await ownLocation(trx, scope);
      const settings = await marketingSettings(trx, scope.organisationId);
      const guests = await locationGuests(trx, scope.organisationId, location);
      return countAudience(guests, filters, settings.softOptIn, this.clock.now());
    });
  }

  // ── Campaigns ─────────────────────────────────────────────────────────────

  listCampaigns(scope: TenantContext): Promise<MarketingCampaignList> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const rows = await trx
        .selectFrom('marketing_campaign as c')
        .leftJoin('marketing_audience as a', (join) =>
          join.onRef('a.id', '=', 'c.audience_id').onRef('a.location_id', '=', 'c.location_id'),
        )
        .select([
          'c.id',
          'c.name',
          'c.status',
          'c.content',
          'c.default_language',
          'c.scheduled_at',
          'c.finished_at',
          'c.updated_at',
          'a.name as audience_name',
          sql<string | null>`(SELECT count(*) FROM marketing_recipient r
            WHERE r.campaign_id = c.id AND r.location_id = c.location_id AND r.guest_id IS NOT NULL
              AND r.status <> 'skipped')`.as('recipients'),
        ])
        .where('c.organisation_id', '=', scope.organisationId)
        .where('c.location_id', '=', location)
        .orderBy('c.created_at', 'desc')
        .limit(200)
        .execute();
      return {
        items: rows.map((row) => {
          const text = contentFor(row.content, row.default_language as Locale, row.default_language as Locale);
          const started = row.status === 'sending' || row.status === 'sent';
          return {
            id: row.id,
            name: row.name,
            status: row.status as MarketingCampaign['status'],
            audienceName: row.audience_name,
            subject: text?.content.subject ?? null,
            scheduledAt: iso(row.scheduled_at),
            finishedAt: iso(row.finished_at),
            recipients: started ? Number(row.recipients ?? 0) : null,
            updatedAt: new Date(row.updated_at).toISOString(),
          };
        }),
      };
    });
  }

  campaign(scope: TenantContext, id: string): Promise<MarketingCampaign> {
    return this.inScope(scope, async (trx) => toCampaign(await this.campaignRow(trx, scope, id)));
  }

  createCampaign(
    scope: TenantContext,
    body: CreateMarketingCampaignRequest,
    actor: AuditActor,
  ): Promise<MarketingCampaign> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      await ownLocation(trx, scope);
      await this.checkParts(trx, scope, body);
      const now = this.clock.now();
      const row = await trx
        .insertInto('marketing_campaign')
        .values({
          organisation_id: scope.organisationId,
          location_id: location,
          created_by: actor.actorId,
          created_at: now,
          updated_at: now,
          ...campaignColumns(body),
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      const campaign = toCampaign(row);
      await this.write(
        trx,
        scope,
        actor,
        'marketing_campaign.create',
        'marketing_campaign',
        row.id,
        null,
        auditable(campaign),
      );
      return campaign;
    });
  }

  updateCampaign(
    scope: TenantContext,
    id: string,
    body: UpdateMarketingCampaignRequest,
    actor: AuditActor,
  ): Promise<MarketingCampaign> {
    return this.inScope(scope, async (trx) => {
      const before = toCampaign(await this.campaignRow(trx, scope, id, true));
      if (before.version !== body.version) throw stale('campaign');
      if (before.status !== 'draft') throw notDraft();
      await this.checkParts(trx, scope, body);
      const row = await trx
        .updateTable('marketing_campaign')
        .set((eb) => ({ ...campaignColumns(body), updated_at: this.clock.now(), version: eb('version', '+', 1) }))
        .where('location_id', '=', locationOf(scope))
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
      const after = toCampaign(row);
      await this.write(
        trx,
        scope,
        actor,
        'marketing_campaign.update',
        'marketing_campaign',
        id,
        auditable(before),
        auditable(after),
      );
      return after;
    });
  }

  /** The e-mail as a guest of this language would get it (FEAT-026 § 5); the sender warning of DR-175 with it. */
  preview(scope: TenantContext, id: string, language: Locale | undefined): Promise<MarketingPreview> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const row = await this.campaignRow(trx, scope, id);
      const fallback = row.default_language as Locale;
      const text = contentFor(row.content, language ?? fallback, fallback);
      if (!text) throw ApiError.notFound();
      const place = await trx
        .selectFrom('location')
        .select(['name', 'public_slug'])
        .where('id', '=', location)
        .executeTakeFirstOrThrow();
      const settings = await marketingSettings(trx, scope.organisationId);
      const published = await publishedEmailDesign(trx, location);
      const base = (process.env.PUBLIC_BOOKING_BASE_URL || PREVIEW_BASE).replace(/\/+$/, '');
      const layout = emailLayout({
        design: published.design,
        locale: text.language,
        template: 'marketing_campaign',
        imageUrl: (assetId) => publicImageUrl(base, published.slug, assetId),
        manageLink: null,
      });
      const rendered = renderCampaign({
        locale: text.language,
        content: text.content,
        restaurant: place.name,
        guest: { firstName: 'Anna', name: 'Anna de Vries' },
        layout,
        imageUrl: row.image_asset_id ? campaignImageUrl(base, row.id) : null,
        buttonUrl: campaignTarget(base, place.public_slug, row.id, parseCta(row.cta)),
        unsubscribeUrl: `${base}/unsubscribe/preview`,
        footerAddress: settings.footerAddress,
        test: false,
      });
      return {
        language: text.language,
        subject: rendered.subject,
        previewText: text.content.previewText,
        html: rendered.html,
        text: rendered.text,
        sender: selectSender(settings, place.name, this.sender.fromAddress, rendered.fromName),
      };
    });
  }

  /**
   * A test of one language to the signed-in staff member's own address,
   * through the one sender (a recipient row of its own, basis `test`). Allowed
   * in any status but cancelled; it never counts in the results.
   */
  test(scope: TenantContext, id: string, body: MarketingTestRequest, actor: AuditActor): Promise<MarketingTestQueued> {
    const location = locationOf(scope);
    if (!actor.actorId) throw ApiError.forbidden();
    const userId = actor.actorId;
    return this.inScope(scope, async (trx) => {
      const row = await this.campaignRow(trx, scope, id, true);
      if (row.status === 'cancelled') throw notDraft();
      if (!contentFor(row.content, body.language, row.default_language as Locale)) {
        throw ApiError.validation([{ field: 'language', code: 'MARKETING_LANGUAGE_MISSING' }]);
      }
      const user = await trx.selectFrom('user_').select('email').where('id', '=', userId).executeTakeFirstOrThrow();
      const now = this.clock.now();
      const recipient = await trx
        .insertInto('marketing_recipient')
        .values({
          organisation_id: scope.organisationId,
          location_id: location,
          campaign_id: id,
          test_user_id: userId,
          language: body.language,
          basis: 'test',
          status: 'queued',
          created_at: now,
          updated_at: now,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      const queued = await this.notifications.marketing(
        trx,
        { organisationId: scope.organisationId, locationId: location },
        { marketingRecipientId: recipient.id, language: body.language, email: user.email },
        now,
      );
      await this.write(trx, scope, actor, 'marketing_campaign.test', 'marketing_campaign', id, null, {
        language: body.language,
      });
      return { notificationId: queued.notificationId, toMasked: queued.toMasked ?? '***', language: body.language };
    });
  }

  /**
   * Send now or later (ADR 0016: a local date and time of the location; a time
   * that does not exist is refused, a double one needs the occurrence). With
   * `marketing.send` it is scheduled; without it, and with the organisation's
   * approval step on, it waits for approval; otherwise 403.
   */
  schedule(
    scope: TenantContext,
    id: string,
    body: MarketingScheduleRequest,
    actor: AuditActor,
  ): Promise<MarketingCampaign> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const before = toCampaign(await this.campaignRow(trx, scope, id, true));
      if (before.version !== body.version) throw stale('campaign');
      if (before.status !== 'draft') throw notDraft();
      await this.checkParts(trx, scope, before);
      const zone = (
        await trx.selectFrom('location').select('timezone').where('id', '=', location).executeTakeFirstOrThrow()
      ).timezone;
      const now = this.clock.now();
      const at = body.when === 'now' ? now : this.instant(body, zone, now);
      const settings = await marketingSettings(trx, scope.organisationId);
      const maySend =
        actor.actorId !== null &&
        (await this.permissions.decide(actor.actorId, 'marketing.send', {
          organisationId: scope.organisationId,
          locationId: location,
        })) === 'granted';
      if (!maySend && !settings.approvalRequired) throw ApiError.forbidden();
      const status = maySend ? 'scheduled' : 'awaiting_approval';
      const row = await trx
        .updateTable('marketing_campaign')
        .set((eb) => ({
          status,
          scheduled_at: at,
          next_batch_at: maySend ? at : null,
          submitted_by: actor.actorId,
          submitted_at: now,
          ...(maySend ? { approved_by: actor.actorId, approved_at: now } : {}),
          updated_at: now,
          version: eb('version', '+', 1),
        }))
        .where('location_id', '=', location)
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
      const after = toCampaign(row);
      await this.write(
        trx,
        scope,
        actor,
        `marketing_campaign.${status === 'scheduled' ? 'schedule' : 'submit'}`,
        'marketing_campaign',
        id,
        statusOf(before),
        statusOf(after),
      );
      return after;
    });
  }

  approve(
    scope: TenantContext,
    id: string,
    body: MarketingVersionRequest,
    actor: AuditActor,
  ): Promise<MarketingCampaign> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const before = toCampaign(await this.campaignRow(trx, scope, id, true));
      if (before.version !== body.version) throw stale('campaign');
      if (before.status !== 'awaiting_approval') {
        throw ApiError.conflict('MARKETING_NOT_AWAITING_APPROVAL', 'This campaign is not waiting for approval.');
      }
      const now = this.clock.now();
      const planned = before.scheduledAt ? new Date(before.scheduledAt) : now;
      const at = planned.getTime() > now.getTime() ? planned : now;
      const row = await trx
        .updateTable('marketing_campaign')
        .set((eb) => ({
          status: 'scheduled',
          scheduled_at: at,
          next_batch_at: at,
          approved_by: actor.actorId,
          approved_at: now,
          updated_at: now,
          version: eb('version', '+', 1),
        }))
        .where('location_id', '=', location)
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
      const after = toCampaign(row);
      await this.write(
        trx,
        scope,
        actor,
        'marketing_campaign.approve',
        'marketing_campaign',
        id,
        statusOf(before),
        statusOf(after),
      );
      return after;
    });
  }

  /** Stops a campaign: nothing more is queued, and e-mails queued but not yet sent are skipped by the sender. */
  cancel(
    scope: TenantContext,
    id: string,
    body: MarketingVersionRequest,
    actor: AuditActor,
  ): Promise<MarketingCampaign> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const before = toCampaign(await this.campaignRow(trx, scope, id, true));
      if (before.version !== body.version) throw stale('campaign');
      if (!['draft', 'awaiting_approval', 'scheduled', 'sending'].includes(before.status)) {
        throw ApiError.conflict('MARKETING_NOT_CANCELLABLE', 'A sent or cancelled campaign cannot be cancelled.');
      }
      const now = this.clock.now();
      await trx
        .updateTable('marketing_recipient')
        .set({ status: 'skipped', skip_reason: 'cancelled' })
        .where('location_id', '=', location)
        .where('campaign_id', '=', id)
        .where('status', '=', 'pending')
        .execute();
      const row = await trx
        .updateTable('marketing_campaign')
        .set((eb) => ({
          status: 'cancelled',
          cancelled_at: now,
          next_batch_at: null,
          updated_at: now,
          version: eb('version', '+', 1),
        }))
        .where('location_id', '=', location)
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
      const after = toCampaign(row);
      await this.write(
        trx,
        scope,
        actor,
        'marketing_campaign.cancel',
        'marketing_campaign',
        id,
        statusOf(before),
        statusOf(after),
      );
      return after;
    });
  }

  /**
   * The results (FEAT-026 § 8): the snapshot's guests (tests excluded), what the
   * provider reported, unsubscribes and clicks through this campaign's links,
   * and the reservations made through its button within the attribution
   * window. Opens only while open tracking is on (O3: off, not built in P1).
   */
  results(scope: TenantContext, id: string): Promise<MarketingResults> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const campaign = await this.campaignRow(trx, scope, id);
      const settings = await marketingSettings(trx, scope.organisationId);
      const rows = await trx
        .selectFrom('marketing_recipient as r')
        .leftJoin('notification as n', (join) =>
          join.onRef('n.marketing_recipient_id', '=', 'r.id').onRef('n.location_id', '=', 'r.location_id'),
        )
        .select(['r.status', 'r.skip_reason', 'r.clicked_at', 'r.unsubscribed_at', 'n.status as sent_status'])
        .where('r.location_id', '=', location)
        .where('r.campaign_id', '=', id)
        .where('r.guest_id', 'is not', null)
        .execute();
      const leftOut = Object.fromEntries(LeftOutReasons.options.map((reason) => [reason, 0])) as Record<
        MarketingLeftOutReason,
        number
      >;
      const totals = {
        recipients: 0,
        sent: 0,
        delivered: 0,
        bounced: 0,
        failed: 0,
        skipped: 0,
        unsubscribed: 0,
        clicked: 0,
      };
      for (const row of rows) {
        if (row.unsubscribed_at) totals.unsubscribed += 1;
        if (row.clicked_at) totals.clicked += 1;
        if (row.status === 'skipped') {
          totals.skipped += 1;
          const reason = LeftOutReasons.safeParse(row.skip_reason);
          if (reason.success) leftOut[reason.data] += 1;
          continue;
        }
        totals.recipients += 1;
        if (row.sent_status === 'sent' || row.sent_status === 'delivered' || row.sent_status === 'undelivered')
          totals.sent += 1;
        if (row.sent_status === 'delivered') totals.delivered += 1;
        if (row.sent_status === 'undelivered') totals.bounced += 1;
        if (row.sent_status === 'failed') totals.failed += 1;
        if (row.sent_status === 'skipped') totals.skipped += 1;
      }
      const started = campaign.started_at ? new Date(campaign.started_at) : null;
      let reservations = 0;
      let guests = 0;
      if (started) {
        const until = new Date(started.getTime() + settings.attributionDays * 86_400_000);
        const booked = await trx
          .selectFrom('reservation')
          .select((eb) => [
            eb.fn.countAll<string>().as('reservations'),
            sql<string>`count(DISTINCT guest_id)`.as('guests'),
          ])
          .where('location_id', '=', location)
          .where('source_detail', '=', id)
          .where('created_at', '>=', started)
          .where('created_at', '<', until)
          .executeTakeFirstOrThrow();
        reservations = Number(booked.reservations);
        guests = Number(booked.guests);
      }
      return {
        ...totals,
        reservations,
        guests,
        attributionDays: settings.attributionDays,
        opened: null,
        leftOut,
      };
    });
  }

  /** The campaign's image for the staff preview (marketing.read): clean and of this location, else 404. */
  async image(scope: TenantContext, id: string) {
    const row = await this.inScope(scope, (trx) => this.campaignRow(trx, scope, id));
    if (!row.image_asset_id) throw ApiError.notFound();
    return this.assets.voucherContent(scope, row.image_asset_id);
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  private instant(body: Extract<MarketingScheduleRequest, { when: 'later' }>, zone: string, now: Date): Date {
    const resolution = resolveLocal(body.date, body.time, zone, body.occurrence);
    if (resolution.kind === 'nonexistent') throw ApiError.nonexistentLocalTime('time');
    if (resolution.kind === 'ambiguous') {
      throw ApiError.ambiguousLocalTime(
        'time',
        resolution.options.map((option) => ({
          occurrence: option.occurrence,
          at: option.instant.toISOString(),
          offsetMinutes: option.offsetMinutes,
        })),
      );
    }
    if (resolution.instant.getTime() <= now.getTime()) {
      throw ApiError.validation([{ field: 'time', code: 'MARKETING_TIME_PAST' }]);
    }
    return resolution.instant;
  }

  /** The audience, the image and the attached offer, experience or gift card must be this location's (else 422). */
  private async checkParts(
    trx: Transaction<DB>,
    scope: TenantContext,
    body: { audienceId: string | null; imageAssetId: string | null; cta: MarketingCta },
  ): Promise<void> {
    const location = locationOf(scope);
    if (body.audienceId) {
      const audience = await trx
        .selectFrom('marketing_audience')
        .select('id')
        .where('location_id', '=', location)
        .where('id', '=', body.audienceId)
        .where('archived_at', 'is', null)
        .executeTakeFirst();
      if (!audience) throw ApiError.validation([{ field: 'audienceId', code: 'unknown' }]);
    }
    if (body.imageAssetId) {
      const clean = await this.assets.cleanIds(trx, scope, [body.imageAssetId]);
      if (!clean.has(body.imageAssetId)) throw ApiError.validation([{ field: 'imageAssetId', code: 'unknown' }]);
    }
    const cta = body.cta;
    if (cta.kind === 'booking') return;
    const found =
      cta.kind === 'offer'
        ? await trx
            .selectFrom('offer')
            .select('id')
            .where('organisation_id', '=', scope.organisationId)
            .where((eb) => eb.or([eb('location_id', 'is', null), eb('location_id', '=', location)]))
            .where('id', '=', cta.id)
            .where('archived', '=', false)
            .executeTakeFirst()
        : cta.kind === 'experience'
          ? await trx
              .selectFrom('booking_experience')
              .select('id')
              .where('location_id', '=', location)
              .where('id', '=', cta.id)
              .executeTakeFirst()
          : await trx
              .selectFrom('gift_card_product')
              .select('id')
              .where('organisation_id', '=', scope.organisationId)
              .where((eb) => eb.or([eb('location_id', 'is', null), eb('location_id', '=', location)]))
              .where('id', '=', cta.id)
              .where('archived_at', 'is', null)
              .executeTakeFirst();
    if (!found) throw ApiError.validation([{ field: 'cta.id', code: 'unknown' }]);
  }

  private async audienceRow(trx: Transaction<DB>, scope: TenantContext, id: string, lock = false) {
    let query = trx
      .selectFrom('marketing_audience')
      .selectAll()
      .where('organisation_id', '=', scope.organisationId)
      .where('location_id', '=', locationOf(scope))
      .where('id', '=', id)
      .where('archived_at', 'is', null);
    if (lock) query = query.forUpdate();
    const row = await query.executeTakeFirst();
    if (!row) throw ApiError.notFound();
    return row;
  }

  private async campaignRow(trx: Transaction<DB>, scope: TenantContext, id: string, lock = false) {
    let query = trx
      .selectFrom('marketing_campaign')
      .selectAll()
      .where('organisation_id', '=', scope.organisationId)
      .where('location_id', '=', locationOf(scope))
      .where('id', '=', id);
    if (lock) query = query.forUpdate();
    const row = await query.executeTakeFirst();
    if (!row) throw ApiError.notFound();
    return row;
  }

  private async write(
    trx: Transaction<DB>,
    scope: TenantContext,
    actor: AuditActor,
    action: string,
    entityType: 'marketing_audience' | 'marketing_campaign',
    id: string,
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
        entityId: id,
        before: (before ?? undefined) as never,
        after: (after ?? undefined) as never,
      },
      this.clock.now(),
    );
  }
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function locationOf(scope: TenantContext): string {
  if (!scope.locationId) throw ApiError.notFound();
  return scope.locationId;
}

async function ownLocation(trx: Transaction<DB>, scope: TenantContext): Promise<void> {
  const row = await trx
    .selectFrom('location')
    .select('id')
    .where('organisation_id', '=', scope.organisationId)
    .where('id', '=', locationOf(scope))
    .executeTakeFirst();
  if (!row) throw ApiError.notFound();
}

const iso = (value: Date | string | null): string | null => (value ? new Date(value).toISOString() : null);

function toAudience(row: Selectable<AudienceRow>): MarketingAudience {
  return {
    id: row.id,
    name: row.name,
    filters: parseFilters(row.filters),
    version: row.version,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

function toCampaign(row: Selectable<CampaignRow>): MarketingCampaign {
  const content = MarketingContentByLanguage.safeParse(row.content);
  return {
    id: row.id,
    name: row.name,
    status: row.status as MarketingCampaign['status'],
    channel: 'email',
    audienceId: row.audience_id,
    defaultLanguage: row.default_language as Locale,
    content: content.success ? content.data : {},
    imageAssetId: row.image_asset_id,
    cta: parseCta(row.cta),
    scheduledAt: iso(row.scheduled_at),
    startedAt: iso(row.started_at),
    finishedAt: iso(row.finished_at),
    submittedAt: iso(row.submitted_at),
    approvedAt: iso(row.approved_at),
    cancelledAt: iso(row.cancelled_at),
    version: row.version,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

function campaignColumns(body: CreateMarketingCampaignRequest) {
  return {
    name: body.name,
    audience_id: body.audienceId,
    default_language: body.defaultLanguage,
    content: JSON.stringify(body.content),
    image_asset_id: body.imageAssetId,
    cta: JSON.stringify(body.cta),
  };
}

/** The audit never holds the campaign's text (it may name guests or offers): the shape and the languages only. */
function auditable(campaign: MarketingCampaign) {
  return {
    name: campaign.name,
    status: campaign.status,
    audienceId: campaign.audienceId,
    languages: Object.keys(campaign.content),
    imageAssetId: campaign.imageAssetId,
    cta: campaign.cta,
    version: campaign.version,
  };
}

const statusOf = (campaign: MarketingCampaign) => ({
  status: campaign.status,
  scheduledAt: campaign.scheduledAt,
  version: campaign.version,
});

function stale(subject: string): ApiError {
  return ApiError.conflict('STALE_VERSION', `The ${subject} was changed by someone else; reload and try again.`);
}

function notDraft(): ApiError {
  return new ApiError(
    HttpStatus.CONFLICT,
    'conflict',
    'MARKETING_CAMPAIGN_NOT_DRAFT',
    'Only a draft can be changed or sent; this campaign is already on its way, sent or cancelled.',
  );
}

export type { LocationScope };
