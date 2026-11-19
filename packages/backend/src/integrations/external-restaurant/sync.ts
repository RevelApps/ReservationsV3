import {
  type ExternalProductModel,
  type ExternalRecordIssue,
  type ExternalRestaurantModel,
  type ExternalSyncKind,
  MAX_RUN_ISSUES,
  normaliseExternal,
  type RevenueRecordModel,
} from '@guestit/contracts';
import { currentCorrelationId, type Logger } from '@guestit/observability/node';
import { sql, type Transaction } from 'kysely';
import type { Database } from '../../database/database.ts';
import type { DB } from '../../database/db.generated.ts';
import { type TenantContext, withTenantContext } from '../../database/tenant-context.ts';
import type { JobQueue } from '../../jobs/queue.ts';
import { addDays, localDateAt } from '../../time/time.ts';
import {
  type ExternalDataConfig,
  type ExternalRestaurantProvider,
  type ProviderPage,
  ProviderUnavailableError,
} from './provider.ts';

/**
 * Synchronisation of one verified external link (block B34;
 * docs/integrations/EXTERNAL-RESTAURANT-DATA.md § Synchronisation; DR-98).
 *
 * Per kind — reference data, products, revenue — one run:
 * - only a **verified** link is synchronised (checked first, in the tenant);
 * - a run that failed (or was interrupted) is **resumed** from its checkpoint,
 *   the provider's paging cursor, instead of starting over;
 * - each page is written in one tenant transaction together with the new
 *   checkpoint, so a crash never loses or repeats more than one page;
 * - writes are **upserts keyed on (link, external id)** that change a row only
 *   when a value differs: a second sync with unchanged data changes nothing;
 * - an **invalid record** is rejected with its id, field and code (never its
 *   values) and the run goes on;
 * - a **transport error** marks the run failed with a short code, keeps the
 *   checkpoint and is thrown, so the job retries with back-off; repeated
 *   failure ends in the dead-letter queue, which raises an alert.
 *
 * Reference data overwrites the fields the provider owns (DR-98 b) and is
 * audited; products and revenue are stored only (DR-98 a).
 */

export const SYNC_KINDS: readonly ExternalSyncKind[] = ['reference', 'products', 'revenue'];
/** Revenue is fetched for the location's last 35 business dates, today included. */
export const REVENUE_WINDOW_DAYS = 35;

export interface ExternalSyncDeps {
  db: Database;
  provider: ExternalRestaurantProvider;
  logger: Logger;
  now: () => Date;
}

export interface KindOutcome {
  kind: ExternalSyncKind;
  status: 'succeeded' | 'failed';
  seen: number;
  changed: number;
  rejected: number;
}

export type SyncOutcome = { skipped: true } | { skipped: false; kinds: KindOutcome[] };

interface LinkRow {
  id: string;
  status: string;
  external_restaurant_id: string;
  timezone: string;
}

interface RunRow {
  id: string;
  checkpoint: string | null;
  records_seen: number;
  records_changed: number;
  records_rejected: number;
  issues: unknown;
}

interface Checkpoint {
  cursor: string | null;
  from?: string;
  to?: string;
}

/** Runs every kind for one link; throws the first transport error after trying all kinds. */
export async function syncExternalLink(
  deps: ExternalSyncDeps,
  scope: Required<TenantContext>,
  linkId: string,
): Promise<SyncOutcome> {
  const link = await withTenantContext(deps.db, scope, (trx) =>
    trx
      .selectFrom('external_restaurant_link as x')
      .innerJoin('location as l', 'l.id', 'x.location_id')
      .select(['x.id', 'x.status', 'x.external_restaurant_id', 'l.timezone'])
      .where('x.id', '=', linkId)
      .where('x.organisation_id', '=', scope.organisationId)
      .where('x.location_id', '=', scope.locationId)
      .executeTakeFirst(),
  );
  if (!link || link.status !== 'verified') {
    deps.logger.info('external link not verified: not synchronised', {
      operation: 'external.sync',
      outcome: 'skipped',
    });
    return { skipped: true };
  }
  const kinds: KindOutcome[] = [];
  let transport: ProviderUnavailableError | null = null;
  for (const kind of SYNC_KINDS) {
    try {
      kinds.push(await runKind(deps, scope, link, kind));
    } catch (error) {
      if (!(error instanceof ProviderUnavailableError)) throw error;
      transport ??= error;
      kinds.push({ kind, status: 'failed', seen: 0, changed: 0, rejected: 0 });
    }
  }
  deps.logger.info('external link synchronised', {
    operation: 'external.sync',
    outcome: transport ? 'failure' : 'success',
    kinds: kinds.map((k) => `${k.kind}:${k.status}:${k.changed}/${k.seen}/${k.rejected}`).join(' '),
  });
  if (transport) throw transport;
  return { skipped: false, kinds };
}

async function runKind(
  deps: ExternalSyncDeps,
  scope: Required<TenantContext>,
  link: LinkRow,
  kind: ExternalSyncKind,
): Promise<KindOutcome> {
  const now = deps.now();
  const run = await withTenantContext(deps.db, scope, (trx) => openRun(trx, scope, link.id, kind, now));
  const saved: Checkpoint = run.checkpoint ? (JSON.parse(run.checkpoint) as Checkpoint) : { cursor: null };
  const today = localDateAt(now, link.timezone);
  // A resumed revenue run keeps its window, so its cursor stays meaningful.
  const window =
    kind === 'revenue'
      ? { from: saved.from ?? addDays(today, -(REVENUE_WINDOW_DAYS - 1)), to: saved.to ?? today }
      : { from: undefined, to: undefined };
  let cursor = saved.cursor;
  let totals = { seen: run.records_seen, changed: run.records_changed, rejected: run.records_rejected };
  let issues = Array.isArray(run.issues) ? (run.issues as ExternalRecordIssue[]) : [];

  for (;;) {
    let page: ProviderPage;
    try {
      page = await fetchPage(deps.provider, kind, link.external_restaurant_id, cursor, window);
    } catch (error) {
      const failure = error instanceof ProviderUnavailableError ? error.code : 'provider_error';
      await withTenantContext(deps.db, scope, (trx) => failRun(trx, run.id, failure, deps.now()));
      throw error instanceof ProviderUnavailableError ? error : new ProviderUnavailableError('provider_error');
    }
    if (kind === 'reference' && page.items.length === 0) {
      // The record is gone from the provider: the run fails without retrying (nothing to retry for).
      issues = [...issues, { externalId: link.external_restaurant_id, field: 'record', code: 'not_found' }];
      await withTenantContext(deps.db, scope, async (trx) => {
        await trx
          .updateTable('external_sync_run')
          .set({ issues: JSON.stringify(issues.slice(0, MAX_RUN_ISSUES)) })
          .where('id', '=', run.id)
          .execute();
        await failRun(trx, run.id, 'record_not_found', deps.now());
      });
      return { kind, status: 'failed', ...totals };
    }
    const next: Checkpoint = { cursor: page.next, ...(window.from ? { from: window.from, to: window.to } : {}) };
    const result = await withTenantContext(deps.db, scope, async (trx) => {
      const applied = await applyPage(trx, scope, link.id, kind, page.items, deps.now());
      totals = {
        seen: totals.seen + page.items.length,
        changed: totals.changed + applied.changed,
        rejected: totals.rejected + applied.rejected,
      };
      issues = [...issues, ...applied.issues].slice(0, MAX_RUN_ISSUES);
      await trx
        .updateTable('external_sync_run')
        .set({
          checkpoint: page.next === null ? null : JSON.stringify(next),
          records_seen: totals.seen,
          records_changed: totals.changed,
          records_rejected: totals.rejected,
          issues: JSON.stringify(issues),
          ...(page.next === null ? { status: 'succeeded', finished_at: deps.now() } : {}),
        })
        .where('id', '=', run.id)
        .execute();
      return page.next;
    });
    if (result === null) return { kind, status: 'succeeded', ...totals };
    cursor = result;
  }
}

/** The open (running or failed) run of this link and kind, resumed; else a new one. */
async function openRun(
  trx: Transaction<DB>,
  scope: Required<TenantContext>,
  linkId: string,
  kind: ExternalSyncKind,
  now: Date,
): Promise<RunRow> {
  const open = await trx
    .selectFrom('external_sync_run')
    .select(['id', 'checkpoint', 'records_seen', 'records_changed', 'records_rejected', 'issues'])
    .where('link_id', '=', linkId)
    .where('kind', '=', kind)
    .where('status', '<>', 'succeeded')
    .forUpdate()
    .executeTakeFirst();
  if (open) {
    await trx
      .updateTable('external_sync_run')
      .set((eb) => ({ status: 'running', finished_at: null, failure: null, attempts: eb('attempts', '+', 1) }))
      .where('id', '=', open.id)
      .execute();
    return open;
  }
  return trx
    .insertInto('external_sync_run')
    .values({
      organisation_id: scope.organisationId,
      location_id: scope.locationId,
      link_id: linkId,
      kind,
      started_at: now,
    })
    .returning(['id', 'checkpoint', 'records_seen', 'records_changed', 'records_rejected', 'issues'])
    .executeTakeFirstOrThrow();
}

async function failRun(trx: Transaction<DB>, runId: string, failure: string, now: Date): Promise<void> {
  await trx
    .updateTable('external_sync_run')
    .set({ status: 'failed', finished_at: now, failure: failure.slice(0, 300) })
    .where('id', '=', runId)
    .execute();
}

async function fetchPage(
  provider: ExternalRestaurantProvider,
  kind: ExternalSyncKind,
  externalId: string,
  cursor: string | null,
  window: { from?: string; to?: string },
): Promise<ProviderPage> {
  if (kind === 'reference') {
    const record = await provider.restaurant(externalId);
    return { items: record === null ? [] : [record], next: null };
  }
  if (kind === 'products') return provider.products(externalId, cursor);
  return provider.revenue(externalId, window.from!, window.to!, cursor);
}

async function applyPage(
  trx: Transaction<DB>,
  scope: Required<TenantContext>,
  linkId: string,
  kind: ExternalSyncKind,
  items: unknown[],
  now: Date,
): Promise<{ changed: number; rejected: number; issues: ExternalRecordIssue[] }> {
  const issues: ExternalRecordIssue[] = [];
  let changed = 0;
  let rejected = 0;
  for (const raw of items) {
    const record = normaliseExternal(kind, raw);
    if (!record.ok) {
      rejected += 1;
      issues.push(...record.issues);
      continue;
    }
    if (kind === 'reference') {
      changed += await applyReference(trx, scope, record.value as ExternalRestaurantModel, now);
    } else if (kind === 'products') {
      changed += await upsertProduct(trx, scope, linkId, record.value as ExternalProductModel, now);
    } else {
      changed += await upsertRevenue(trx, scope, linkId, record.value as RevenueRecordModel, now);
    }
  }
  return { changed, rejected, issues };
}

/** Overwrites the provider-owned location fields when one differs (DR-98 b); audited. Returns 1 if changed. */
async function applyReference(
  trx: Transaction<DB>,
  scope: Required<TenantContext>,
  record: ExternalRestaurantModel,
  now: Date,
): Promise<number> {
  const current = await trx
    .selectFrom('location')
    .select(['name', 'address_line', 'postal_code', 'town', 'phone', 'vat_number', 'coc_number'])
    .where('organisation_id', '=', scope.organisationId)
    .where('id', '=', scope.locationId)
    .forUpdate()
    .executeTakeFirstOrThrow();
  const next = {
    name: record.name,
    address_line: record.street,
    postal_code: record.postcode,
    town: record.town,
    phone: record.phone,
    vat_number: record.vatNumber,
    coc_number: record.cocNumber,
  };
  const keys = Object.keys(next) as (keyof typeof next)[];
  const differs = keys.filter((key) => current[key] !== next[key]);
  if (differs.length === 0) return 0;
  await trx
    .updateTable('location')
    .set((eb) => ({ ...next, version: eb('version', '+', 1) }))
    .where('organisation_id', '=', scope.organisationId)
    .where('id', '=', scope.locationId)
    .execute();
  const pick = (source: Record<string, unknown>) => Object.fromEntries(differs.map((key) => [key, source[key]]));
  await trx
    .insertInto('audit_event')
    .values({
      organisation_id: scope.organisationId,
      location_id: scope.locationId,
      actor_type: 'system',
      actor_id: null,
      occurred_at: now,
      action: 'location.external_updated',
      entity_type: 'location',
      entity_id: scope.locationId,
      before_json: JSON.stringify(pick(current)),
      after_json: JSON.stringify(pick(next)),
      reason: null,
      correlation_id: currentCorrelationId() ?? null,
    })
    .execute();
  return 1;
}

async function upsertProduct(
  trx: Transaction<DB>,
  scope: Required<TenantContext>,
  linkId: string,
  p: ExternalProductModel,
  now: Date,
): Promise<number> {
  const values = {
    name: p.name,
    group_external_id: p.groupId,
    group_name: p.groupName,
    price_cents: p.priceCents,
    active: p.active,
    synced_at: now,
  };
  const rows = await trx
    .insertInto('external_product')
    .values({
      organisation_id: scope.organisationId,
      location_id: scope.locationId,
      link_id: linkId,
      external_id: p.externalId,
      ...values,
    })
    .onConflict((oc) =>
      oc
        .columns(['link_id', 'external_id'])
        .doUpdateSet(values)
        .where(
          sql<boolean>`(external_product.name, external_product.group_external_id, external_product.group_name,
            external_product.price_cents, external_product.active)
            IS DISTINCT FROM (excluded.name, excluded.group_external_id, excluded.group_name,
            excluded.price_cents, excluded.active)`,
        ),
    )
    .returning('id')
    .execute();
  return rows.length;
}

async function upsertRevenue(
  trx: Transaction<DB>,
  scope: Required<TenantContext>,
  linkId: string,
  r: RevenueRecordModel,
  now: Date,
): Promise<number> {
  const values = {
    business_date: r.businessDate,
    amount_cents: r.amountCents,
    currency: r.currency,
    table_ref: r.tableRef,
    closed_at: r.closedAt === null ? null : new Date(r.closedAt),
    synced_at: now,
  };
  const rows = await trx
    .insertInto('revenue_record')
    .values({
      organisation_id: scope.organisationId,
      location_id: scope.locationId,
      link_id: linkId,
      external_id: r.externalId,
      ...values,
    })
    .onConflict((oc) =>
      oc
        .columns(['link_id', 'external_id'])
        .doUpdateSet(values)
        .where(
          sql<boolean>`(revenue_record.business_date, revenue_record.amount_cents, revenue_record.currency,
            revenue_record.table_ref, revenue_record.closed_at)
            IS DISTINCT FROM (excluded.business_date, excluded.amount_cents, excluded.currency,
            excluded.table_ref, excluded.closed_at)`,
        ),
    )
    .returning('id')
    .execute();
  return rows.length;
}

/**
 * The hourly sweep (job `external.sync-sweep`): with the switch on, enqueues
 * one sync job per verified link; with it off, only logs (DR-98 d). Returns
 * the number of jobs enqueued.
 */
export async function externalSyncSweep(
  db: Database,
  queue: JobQueue,
  config: ExternalDataConfig,
  logger: Logger,
): Promise<number> {
  if (!config.enabled) {
    logger.info('external data synchronisation is off (EXTERNAL_DATA)', {
      operation: 'external.sweep',
      outcome: 'off',
    });
    return 0;
  }
  const { rows } = await sql<{ id: string; organisation_id: string; location_id: string }>`
    SELECT id, organisation_id, location_id FROM app_external_links_to_sync()`.execute(db);
  await db.transaction().execute(async (trx) => {
    for (const row of rows) {
      await queue.enqueue(trx, 'externalSyncLink', {
        scope: { organisationId: row.organisation_id, locationId: row.location_id },
        payload: { linkId: row.id },
        singletonKey: row.id,
      });
    }
  });
  logger.info('external links queued for synchronisation', {
    operation: 'external.sweep',
    outcome: 'success',
    links: rows.length,
  });
  return rows.length;
}

/**
 * The job `external.sync-link`: does nothing while the switch is off (a job
 * queued before it was switched off); fails, to retry and alert, when the
 * switch is on but no provider is configured.
 */
export async function externalSyncJob(
  deps: Omit<ExternalSyncDeps, 'provider'> & { provider: ExternalRestaurantProvider | null },
  config: ExternalDataConfig,
  scope: TenantContext | undefined,
  linkId: string,
): Promise<SyncOutcome> {
  if (!config.enabled) {
    deps.logger.info('external data synchronisation is off (EXTERNAL_DATA)', {
      operation: 'external.sync',
      outcome: 'off',
    });
    return { skipped: true };
  }
  if (!scope?.locationId) throw new Error('external.sync-link needs a location scope');
  if (!deps.provider) throw new ProviderUnavailableError('provider_not_configured');
  return syncExternalLink({ ...deps, provider: deps.provider }, { ...scope, locationId: scope.locationId }, linkId);
}
