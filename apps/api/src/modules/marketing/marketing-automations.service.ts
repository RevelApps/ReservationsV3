import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type Locale,
  MARKETING_AUTOMATION_DAYS,
  MARKETING_AUTOMATION_WINDOW,
  type MarketingAutomation,
  type MarketingAutomationChannel,
  type MarketingAutomationKind,
  type MarketingAutomationList,
  type MarketingAutomationPreviewQuery,
  type MarketingAutomationStatus,
  MarketingContentByLanguage,
  type MarketingPreview,
  type MarketingResults,
  MarketingSmsContentByLanguage,
  type MarketingVersionRequest,
  type UpdateMarketingAutomationRequest,
} from '@guestit/contracts';
import { marketingSettings, parseCta } from '@guestit/backend';
import { type Selectable, sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB, MarketingAutomation as AutomationRow } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { type AuditActor, AuditWriter } from '../audit/audit-writer';
import { PermissionChecker } from '../tenancy/access';
import { ScopedRepository } from '../tenancy/scoped-repository';
import { MARKETING_SMS, type MarketingSmsConfig } from './marketing.config';
import { MarketingService } from './marketing.service';
import { smsUnavailable } from './marketing-sms.service';

const KINDS: readonly MarketingAutomationKind[] = ['win_back', 'thank_you'];
const SUMMARY_DAYS = 30;

/**
 * Marketing automations of a location (FEAT-026 P3; DR-177): win-back and
 * thank-you after the first visit. Each is saved while off (marketing.edit),
 * switched on with the campaigns' approval step (marketing.send, or waiting
 * for approval while the organisation's approval step is on), and switched
 * off by marketing.edit (the safe direction). The worker evaluates them
 * (`marketing.automation-run`) and the campaign pipeline sends them, so the
 * consent rules, quiet hours, the frequency cap and the SMS budget apply
 * unchanged. Every change is authorised, idempotent (Idempotency-Key),
 * version-checked and audited without any text.
 */
@Injectable()
export class MarketingAutomationsService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(PermissionChecker) private readonly permissions: PermissionChecker,
    @Inject(MarketingService) private readonly marketing: MarketingService,
    @Inject(MARKETING_SMS) private readonly sms: MarketingSmsConfig,
  ) {
    super(database);
  }

  /** Both automations; one never saved shows its defaults, off. */
  list(scope: TenantContext): Promise<MarketingAutomationList> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const rows = await trx
        .selectFrom('marketing_automation')
        .selectAll()
        .select(sql<string | null>`to_char(last_run_date, 'YYYY-MM-DD')`.as('last_run'))
        .where('organisation_id', '=', scope.organisationId)
        .where('location_id', '=', location)
        .execute();
      const language = await this.defaultLanguage(trx, scope);
      const since = new Date(this.clock.now().getTime() - SUMMARY_DAYS * 86_400_000);
      const items: MarketingAutomation[] = [];
      for (const kind of KINDS) {
        const row = rows.find((candidate) => candidate.kind === kind);
        const summary = row ? await this.summary(trx, location, row.id, since) : { sent: 0, reservations: 0 };
        items.push(row ? toAutomation(row, row.last_run, summary) : defaults(kind, language));
      }
      return { items };
    });
  }

  update(
    scope: TenantContext,
    kind: MarketingAutomationKind,
    body: UpdateMarketingAutomationRequest,
    actor: AuditActor,
  ): Promise<MarketingAutomation> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const before = await this.row(trx, scope, kind, true);
      if ((before?.version ?? 0) !== body.version) throw stale();
      if (before && before.status !== 'off') throw notOff();
      const range = MARKETING_AUTOMATION_DAYS[kind];
      if (body.days < range.min || body.days > range.max) {
        throw new ApiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'validation',
          'MARKETING_AUTOMATION_DAYS',
          `The number of days must be between ${range.min} and ${range.max}.`,
          [{ field: 'days', code: 'MARKETING_AUTOMATION_DAYS' }],
        );
      }
      if (body.channel !== 'email' && !this.sms.available) throw smsUnavailable();
      await this.marketing.checkParts(trx, scope, { audienceId: null, imageAssetId: body.imageAssetId, cta: body.cta });
      // The SMS is checked as an SMS campaign's (its length with the opt-out line); its image rule is the contract's.
      if (body.sms) {
        await this.marketing.checkSms(trx, scope, { channel: 'sms', imageAssetId: null, sms: body.sms });
      }
      const now = this.clock.now();
      const sms = body.channel === 'email' ? null : body.sms;
      const columns = {
        channel: body.channel,
        days: body.days,
        window_start: body.windowStart,
        window_end: body.windowEnd,
        default_language: body.defaultLanguage,
        content: JSON.stringify(body.channel === 'sms' ? {} : body.content),
        sms_sender: sms ? sms.sender : null,
        sms_content: sms ? JSON.stringify(sms.content) : null,
        image_asset_id: body.channel === 'sms' ? null : body.imageAssetId,
        cta: JSON.stringify(body.cta),
        updated_at: now,
        updated_by: actor.actorId,
      };
      const row = before
        ? await trx
            .updateTable('marketing_automation')
            .set((eb) => ({ ...columns, version: eb('version', '+', 1) }))
            .where('location_id', '=', location)
            .where('id', '=', before.id)
            .returningAll()
            .executeTakeFirstOrThrow()
        : await trx
            .insertInto('marketing_automation')
            .values({
              organisation_id: scope.organisationId,
              location_id: location,
              kind,
              status: 'off',
              created_at: now,
              ...columns,
            })
            // Two first saves at once: the second finds the row and is stale.
            .onConflict((oc) => oc.columns(['location_id', 'kind']).doNothing())
            .returningAll()
            .executeTakeFirst();
      if (!row) throw stale();
      const after = toAutomation(row, before ? isoDateOf(before.last_run_date) : null, { sent: 0, reservations: 0 });
      await this.write(
        trx,
        scope,
        actor,
        'marketingautomation.update',
        row.id,
        before ? auditable(toAutomation(before, null, { sent: 0, reservations: 0 })) : null,
        auditable(after),
      );
      return this.withSummary(trx, location, row, after);
    });
  }

  /** Switches it on (marketing.send), or submits it for approval (approval step on); otherwise 403. */
  enable(
    scope: TenantContext,
    kind: MarketingAutomationKind,
    body: MarketingVersionRequest,
    actor: AuditActor,
  ): Promise<MarketingAutomation> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const before = await this.row(trx, scope, kind, true);
      if (!before) {
        if (body.version !== 0) throw stale();
        throw ApiError.conflict('MARKETING_AUTOMATION_NOT_SAVED', 'Save the automation before switching it on.');
      }
      if (before.version !== body.version) throw stale();
      if (before.status !== 'off') throw notOff();
      if (before.channel !== 'email' && !this.sms.available) throw smsUnavailable();
      const settings = await marketingSettings(trx, scope.organisationId);
      const maySend =
        actor.actorId !== null &&
        (await this.permissions.decide(actor.actorId, 'marketing.send', {
          organisationId: scope.organisationId,
          locationId: location,
        })) === 'granted';
      if (!maySend && !settings.approvalRequired) throw ApiError.forbidden();
      const now = this.clock.now();
      const row = await trx
        .updateTable('marketing_automation')
        .set((eb) => ({
          ...(maySend
            ? { status: 'on', enabled_at: now, enabled_by: actor.actorId, submitted_at: null }
            : { status: 'awaiting_approval', submitted_at: now, submitted_by: actor.actorId, enabled_at: null }),
          updated_at: now,
          updated_by: actor.actorId,
          version: eb('version', '+', 1),
        }))
        .where('location_id', '=', location)
        .where('id', '=', before.id)
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.write(
        trx,
        scope,
        actor,
        `marketingautomation.${maySend ? 'enable' : 'submit'}`,
        row.id,
        statusOf(before),
        statusOf(row),
      );
      return this.withSummary(trx, location, row, toAutomation(row, isoDateOf(row.last_run_date), null));
    });
  }

  approve(
    scope: TenantContext,
    kind: MarketingAutomationKind,
    body: MarketingVersionRequest,
    actor: AuditActor,
  ): Promise<MarketingAutomation> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const before = await this.row(trx, scope, kind, true);
      if (!before) throw ApiError.notFound();
      if (before.version !== body.version) throw stale();
      if (before.status !== 'awaiting_approval') {
        throw ApiError.conflict('MARKETING_NOT_AWAITING_APPROVAL', 'This automation is not waiting for approval.');
      }
      if (before.channel !== 'email' && !this.sms.available) throw smsUnavailable();
      const now = this.clock.now();
      const row = await trx
        .updateTable('marketing_automation')
        .set((eb) => ({
          status: 'on',
          enabled_at: now,
          enabled_by: actor.actorId,
          submitted_at: null,
          updated_at: now,
          updated_by: actor.actorId,
          version: eb('version', '+', 1),
        }))
        .where('location_id', '=', location)
        .where('id', '=', before.id)
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.write(trx, scope, actor, 'marketingautomation.approve', row.id, statusOf(before), statusOf(row));
      return this.withSummary(trx, location, row, toAutomation(row, isoDateOf(row.last_run_date), null));
    });
  }

  /**
   * Switches it off or withdraws it from approval (marketing.edit): today's
   * messages not yet queued are skipped (`cancelled`), as a cancelled campaign's.
   */
  disable(
    scope: TenantContext,
    kind: MarketingAutomationKind,
    body: MarketingVersionRequest,
    actor: AuditActor,
  ): Promise<MarketingAutomation> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const before = await this.row(trx, scope, kind, true);
      if (!before) throw ApiError.notFound();
      if (before.version !== body.version) throw stale();
      if (before.status === 'off') {
        throw ApiError.conflict('MARKETING_AUTOMATION_OFF', 'This automation is already off.');
      }
      const now = this.clock.now();
      const running = trx
        .selectFrom('marketing_campaign')
        .select('id')
        .where('location_id', '=', location)
        .where('automation_id', '=', before.id)
        .where('status', '=', 'sending');
      await trx
        .updateTable('marketing_recipient')
        .set({ status: 'skipped', skip_reason: 'cancelled' })
        .where('location_id', '=', location)
        .where('campaign_id', 'in', running)
        .where('status', '=', 'pending')
        .execute();
      await trx
        .updateTable('marketing_campaign')
        .set((eb) => ({
          status: 'cancelled',
          cancelled_at: now,
          next_batch_at: null,
          updated_at: now,
          version: eb('version', '+', 1),
        }))
        .where('location_id', '=', location)
        .where('automation_id', '=', before.id)
        .where('status', '=', 'sending')
        .execute();
      const row = await trx
        .updateTable('marketing_automation')
        .set((eb) => ({
          status: 'off',
          enabled_at: null,
          submitted_at: null,
          updated_at: now,
          updated_by: actor.actorId,
          version: eb('version', '+', 1),
        }))
        .where('location_id', '=', location)
        .where('id', '=', before.id)
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.write(trx, scope, actor, 'marketingautomation.disable', row.id, statusOf(before), statusOf(row));
      return this.withSummary(trx, location, row, toAutomation(row, isoDateOf(row.last_run_date), null));
    });
  }

  /** The saved message as a guest would get it; for email_or_sms the e-mail unless ?channel=sms. */
  preview(
    scope: TenantContext,
    kind: MarketingAutomationKind,
    query: MarketingAutomationPreviewQuery,
  ): Promise<MarketingPreview> {
    return this.inScope(scope, async (trx) => {
      const row = await this.row(trx, scope, kind, false);
      if (!row) throw ApiError.notFound();
      const channel = row.channel === 'email' ? 'email' : row.channel === 'sms' ? 'sms' : (query.channel ?? 'email');
      return this.marketing.renderPreview(
        trx,
        scope,
        {
          id: null,
          channel,
          content: channel === 'sms' ? {} : row.content,
          sms_content: channel === 'sms' ? row.sms_content : null,
          sms_sender: channel === 'sms' ? row.sms_sender : null,
          default_language: row.default_language,
          image_asset_id: channel === 'sms' ? null : row.image_asset_id,
          cta: row.cta,
        },
        query.language,
      );
    });
  }

  /** Every run together; each run's reservations within its own attribution window. */
  results(scope: TenantContext, kind: MarketingAutomationKind): Promise<MarketingResults> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const row = await this.row(trx, scope, kind, false);
      if (!row) throw ApiError.notFound();
      const runs = await trx
        .selectFrom('marketing_campaign')
        .select('id')
        .where('location_id', '=', location)
        .where('automation_id', '=', row.id)
        .execute();
      return this.marketing.tally(
        trx,
        scope,
        runs.map((run) => run.id),
        row.channel !== 'email',
      );
    });
  }

  private async row(
    trx: Transaction<DB>,
    scope: TenantContext,
    kind: MarketingAutomationKind,
    lock: boolean,
  ): Promise<Selectable<AutomationRow> | undefined> {
    let query = trx
      .selectFrom('marketing_automation')
      .selectAll()
      .where('organisation_id', '=', scope.organisationId)
      .where('location_id', '=', locationOf(scope))
      .where('kind', '=', kind);
    if (lock) query = query.forUpdate();
    return query.executeTakeFirst();
  }

  /** The location must be the organisation's (404 otherwise); a never-saved automation starts in Dutch, the product default. */
  private async defaultLanguage(trx: Transaction<DB>, scope: TenantContext): Promise<Locale> {
    const place = await trx
      .selectFrom('location')
      .select('id')
      .where('organisation_id', '=', scope.organisationId)
      .where('id', '=', locationOf(scope))
      .executeTakeFirst();
    if (!place) throw ApiError.notFound();
    return 'nl';
  }

  /**
   * The card's figures: messages queued in the last 30 days, and reservations through those runs' button.
   * A message counts at the moment the sender queued it (notification.created_at, the job's clock, as the
   * frequency cap counts it), never by marketing_recipient.updated_at, which a click or an unsubscribe moves.
   */
  private async summary(
    trx: Transaction<DB>,
    location: string,
    automationId: string,
    since: Date,
  ): Promise<{ sent: number; reservations: number }> {
    const sent = await trx
      .selectFrom('marketing_recipient as r')
      .innerJoin('notification as n', (join) =>
        join.onRef('n.marketing_recipient_id', '=', 'r.id').onRef('n.location_id', '=', 'r.location_id'),
      )
      .select((eb) => eb.fn.count<string>('r.id').distinct().as('n'))
      .where('r.location_id', '=', location)
      .where('r.automation_id', '=', automationId)
      .where('r.status', '=', 'queued')
      .where('n.created_at', '>=', since)
      .executeTakeFirstOrThrow();
    const booked = await trx
      .selectFrom('reservation as b')
      .innerJoin('marketing_campaign as c', (join) =>
        join.on(sql<boolean>`c.id::text = b.source_detail`).onRef('c.location_id', '=', 'b.location_id'),
      )
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('b.location_id', '=', location)
      .where('c.automation_id', '=', automationId)
      .where('b.created_at', '>=', since)
      .executeTakeFirstOrThrow();
    return { sent: Number(sent.n), reservations: Number(booked.n) };
  }

  private async withSummary(
    trx: Transaction<DB>,
    location: string,
    row: Selectable<AutomationRow>,
    automation: MarketingAutomation,
  ): Promise<MarketingAutomation> {
    const since = new Date(this.clock.now().getTime() - SUMMARY_DAYS * 86_400_000);
    return { ...automation, summary: await this.summary(trx, location, row.id, since) };
  }

  private async write(
    trx: Transaction<DB>,
    scope: TenantContext,
    actor: AuditActor,
    action: string,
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
        entityType: 'marketing_automation',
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

const iso = (value: Date | string | null): string | null => (value ? new Date(value).toISOString() : null);

/** A `date` column as YYYY-MM-DD (the driver gives a local-midnight Date; read it back in local parts). */
function isoDateOf(value: Date | string | null): string | null {
  if (!value) return null;
  if (typeof value === 'string') return value.slice(0, 10);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}

const clock = (value: string): string => String(value).slice(0, 5);

function toAutomation(
  row: Selectable<AutomationRow>,
  lastRun: string | null,
  summary: { sent: number; reservations: number } | null,
): MarketingAutomation {
  const content = MarketingContentByLanguage.safeParse(row.content);
  const smsContent = MarketingSmsContentByLanguage.safeParse(row.sms_content);
  return {
    kind: row.kind as MarketingAutomationKind,
    status: row.status as MarketingAutomationStatus,
    channel: row.channel as MarketingAutomationChannel,
    days: row.days,
    windowStart: clock(row.window_start),
    windowEnd: clock(row.window_end),
    defaultLanguage: row.default_language as Locale,
    content: content.success ? content.data : {},
    sms:
      row.channel === 'email' ? null : { sender: row.sms_sender, content: smsContent.success ? smsContent.data : {} },
    imageAssetId: row.image_asset_id,
    cta: parseCta(row.cta),
    enabledAt: iso(row.enabled_at),
    submittedAt: iso(row.submitted_at),
    lastRunDate: lastRun,
    version: row.version,
    updatedAt: iso(row.updated_at),
    summary: summary ?? { sent: 0, reservations: 0 },
  };
}

function defaults(kind: MarketingAutomationKind, language: Locale): MarketingAutomation {
  return {
    kind,
    status: 'off',
    channel: 'email',
    days: MARKETING_AUTOMATION_DAYS[kind].default,
    windowStart: MARKETING_AUTOMATION_WINDOW.start,
    windowEnd: MARKETING_AUTOMATION_WINDOW.end,
    defaultLanguage: language,
    content: {},
    sms: null,
    imageAssetId: null,
    cta: { kind: 'booking' },
    enabledAt: null,
    submittedAt: null,
    lastRunDate: null,
    version: 0,
    updatedAt: null,
    summary: { sent: 0, reservations: 0 },
  };
}

/** The audit never holds the message (it may name guests or offers): the shape and the languages only. */
function auditable(automation: MarketingAutomation) {
  return {
    status: automation.status,
    channel: automation.channel,
    days: automation.days,
    windowStart: automation.windowStart,
    windowEnd: automation.windowEnd,
    languages: Object.keys(automation.channel === 'sms' ? (automation.sms?.content ?? {}) : automation.content),
    smsSender: automation.sms?.sender ?? null,
    imageAssetId: automation.imageAssetId,
    cta: automation.cta,
    version: automation.version,
  };
}

const statusOf = (row: Pick<Selectable<AutomationRow>, 'status' | 'version'>) => ({
  status: row.status,
  version: row.version,
});

function stale(): ApiError {
  return ApiError.conflict('STALE_VERSION', 'The automation was changed by someone else; reload and try again.');
}

function notOff(): ApiError {
  return ApiError.conflict(
    'MARKETING_AUTOMATION_NOT_OFF',
    'Switch the automation off (or withdraw it from approval) before changing it.',
  );
}
