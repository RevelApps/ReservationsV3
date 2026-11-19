import { Inject, Injectable } from '@nestjs/common';
import {
  type ExternalDataConfig,
  externalDataFromEnv,
  externalProviderFromEnv,
  type ExternalRestaurantProvider,
  JobQueue,
  ProviderUnavailableError,
} from '@guestit/backend';
import {
  type ExternalLinkStatus,
  type ExternalRecord,
  type ExternalRecordIssue,
  type ExternalRestaurantModel,
  type ExternalRunStatus,
  type ExternalSyncKind,
  type ExternalSyncKindStatus,
  type ExternalSyncStatus,
  externalSyncState,
  normaliseExternal,
} from '@guestit/contracts';
import { HttpStatus } from '@nestjs/common';
import { sql, type Transaction } from 'kysely';
import { ApiError } from '../../../common/api-error';
import { DATABASE } from '../../../database/database.module';
import type { Database } from '../../../database/database';
import type { DB } from '../../../database/db.generated';

export const EXTERNAL_DATA = Symbol('EXTERNAL_DATA');

/** The switch and the provider, read once from the environment (DR-98 d). */
export interface ExternalDataSetup {
  config: ExternalDataConfig;
  provider: ExternalRestaurantProvider | null;
}

export function externalDataSetupFromEnv(env: Record<string, string | undefined>): ExternalDataSetup {
  return { config: externalDataFromEnv(env), provider: externalProviderFromEnv(env) };
}

const KINDS: readonly ExternalSyncKind[] = ['reference', 'products', 'revenue'];

interface SyncRow {
  link_id: string;
  kind: string;
  last_success_at: Date | null;
  last_run_at: Date | null;
  last_status: string | null;
  records_rejected: number;
  issues: unknown;
  failure: string | null;
}

const iso = (value: Date | null) => (value ? new Date(value).toISOString() : null);

const unavailable = () =>
  new ApiError(
    HttpStatus.SERVICE_UNAVAILABLE,
    'server',
    'EXTERNAL_DATA_UNAVAILABLE',
    'The third-party restaurant system is not available.',
  );

/**
 * The api's side of the external restaurant data adapter (block B34; ADR
 * 0015; DR-98): the provider for the console's search and for onboarding from
 * an external record, the sync status per link, and queueing a link's first
 * synchronisation. Synchronisation itself runs in the worker
 * (@guestit/backend, integrations/external-restaurant).
 */
@Injectable()
export class ExternalDataService {
  constructor(
    @Inject(DATABASE) private readonly database: Database | null,
    @Inject(EXTERNAL_DATA) private readonly setup: ExternalDataSetup,
    @Inject(JobQueue) private readonly jobs: JobQueue | null,
  ) {}

  private get db(): Database {
    if (!this.database) throw new Error('DATABASE_URL is not configured');
    return this.database;
  }

  get enabled(): boolean {
    return this.setup.config.enabled;
  }

  private provider(): ExternalRestaurantProvider {
    if (!this.setup.config.enabled || !this.setup.provider) throw unavailable();
    return this.setup.provider;
  }

  /** Records matching the query; invalid provider records are left out. */
  async search(query: string, linked: ReadonlyMap<string, string>): Promise<ExternalRecord[]> {
    let raw: unknown[];
    try {
      raw = await this.provider().search(query);
    } catch (error) {
      if (error instanceof ProviderUnavailableError) throw unavailable();
      throw error;
    }
    return raw.slice(0, 50).flatMap((item) => {
      const record = normaliseExternal('reference', item);
      return record.ok ? [{ ...record.value, linkedLocationId: linked.get(record.value.externalId) ?? null }] : [];
    });
  }

  /** One record read again from the provider (onboarding never trusts the browser's copy). */
  async record(externalId: string): Promise<ExternalRestaurantModel> {
    let raw: unknown;
    try {
      raw = await this.provider().restaurant(externalId);
    } catch (error) {
      if (error instanceof ProviderUnavailableError) throw unavailable();
      throw error;
    }
    if (raw === null) throw ApiError.validation([{ field: 'externalRestaurantId', code: 'not_found' }]);
    const record = normaliseExternal('reference', raw);
    if (!record.ok) throw ApiError.validation([{ field: 'externalRestaurantId', code: 'invalid' }]);
    return record.value;
  }

  /** Queues the link's first synchronisation in the caller's transaction (switch on only). */
  async enqueueSync(
    trx: Transaction<DB>,
    link: { id: string; organisationId: string; locationId: string },
  ): Promise<void> {
    if (!this.setup.config.enabled || !this.jobs) return;
    await this.jobs.enqueue(trx, 'externalSyncLink', {
      scope: { organisationId: link.organisationId, locationId: link.locationId },
      payload: { linkId: link.id },
      singletonKey: link.id,
    });
  }

  /** Sync status of every link (cross-tenant console read; ids, counts and codes only). */
  async statuses(
    links: readonly { id: string; status: ExternalLinkStatus }[],
  ): Promise<Map<string, ExternalSyncStatus>> {
    const [{ rows: runs }, { rows: counts }] = await Promise.all([
      sql<SyncRow>`SELECT * FROM app_admin_external_sync()`.execute(this.db),
      sql<{ link_id: string; products: string; revenue_records: string }>`
        SELECT * FROM app_admin_external_counts()`.execute(this.db),
    ]);
    const byLink = new Map<string, SyncRow[]>();
    for (const row of runs) byLink.set(row.link_id, [...(byLink.get(row.link_id) ?? []), row]);
    const countOf = new Map(counts.map((c) => [c.link_id, c]));
    return new Map(
      links.map((link) => {
        const kinds: ExternalSyncKindStatus[] = KINDS.map((kind) => {
          const row = byLink.get(link.id)?.find((r) => r.kind === kind);
          return {
            kind,
            lastSuccessAt: iso(row?.last_success_at ?? null),
            lastRunAt: iso(row?.last_run_at ?? null),
            lastStatus: (row?.last_status ?? null) as ExternalRunStatus | null,
            rejected: row?.records_rejected ?? 0,
            issues: Array.isArray(row?.issues) ? (row.issues as ExternalRecordIssue[]).slice(0, 10) : [],
            failure: row?.failure ?? null,
          };
        });
        const successes = kinds.map((k) => k.lastSuccessAt);
        const count = countOf.get(link.id);
        return [
          link.id,
          {
            state: externalSyncState(link.status, kinds),
            lastSuccessAt: successes.every((s) => s !== null) ? [...(successes as string[])].sort()[0]! : null,
            kinds,
            products: Number(count?.products ?? 0),
            revenueRecords: Number(count?.revenue_records ?? 0),
          },
        ];
      }),
    );
  }
}
