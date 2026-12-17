import { Inject, Injectable, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { createBoss, JobRuntime, JOBS } from '@guestit/backend';
import type { ErrorReporter, Logger } from '@guestit/observability/node';
import type { TenantContext } from '../../database/tenant-context';
import { ERROR_REPORTER, LOGGER } from '../../observability/observability.module';
import { JOBS_CONNECTION } from '../jobs/jobs.module';
import { GiftCardShopService } from '../gift-card-shop/shop.service';
import { ImportCommitService } from './import-commit.service';

/** Whether this api process runs the import jobs, and how often it looks for them. */
export interface ApiJobsConfig {
  enabled: boolean;
  pollingIntervalSeconds: number;
}
export const API_JOBS_CONFIG = Symbol('API_JOBS_CONFIG');

/** API_JOBS=off stops this process from running import jobs (another api replica runs them). */
export function apiJobsConfigFromEnv(env: NodeJS.ProcessEnv): ApiJobsConfig {
  return { enabled: env.API_JOBS !== 'off', pollingIntervalSeconds: 2 };
}

/**
 * The api's own job consumer (block B25; register DR-103 a): runs only the
 * jobs the catalogue gives to the api — the import commit and rollback, and
 * the settling of an online shop order (FEAT-025 P2), which needs the payment
 * provider and the one gift card issue path — because they write through the
 * api's domain services. The worker skips
 * them. Its pg-boss instance works these queues only: no schedules, no
 * supervision (the worker does both). A commit or rollback whose last
 * attempt fails is marked interrupted / incomplete for a person to resume.
 */
@Injectable()
export class ImportJobsRunner implements OnApplicationBootstrap, OnModuleDestroy {
  private runtime: JobRuntime | null = null;

  constructor(
    @Inject(JOBS_CONNECTION) private readonly connectionString: string | null,
    @Inject(API_JOBS_CONFIG) private readonly config: ApiJobsConfig,
    @Inject(LOGGER) private readonly logger: Logger,
    @Inject(ERROR_REPORTER) private readonly reporter: ErrorReporter,
    @Inject(ImportCommitService) private readonly commits: ImportCommitService,
    @Inject(GiftCardShopService) private readonly shop: GiftCardShopService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.connectionString || !this.config.enabled) return;
    const boss = createBoss({ connectionString: this.connectionString, role: 'producer', max: 2 });
    const scopeOf = (scope: TenantContext | undefined): TenantContext => {
      if (!scope?.locationId) throw new Error('an import job needs a location scope');
      return scope;
    };
    this.runtime = new JobRuntime(
      boss,
      {
        importCommit: async (payload, context) => {
          const scope = scopeOf(context.scope);
          try {
            return await this.commits.runCommit(scope, payload.importJobId);
          } catch (error) {
            if (context.attempt >= JOBS.importCommit.retry.retryLimit) {
              await this.commits.stopAfterFailure(scope, payload.importJobId, 'commit');
            }
            throw error;
          }
        },
        importRollback: async (payload, context) => {
          const scope = scopeOf(context.scope);
          try {
            return await this.commits.runRollback(scope, payload.importJobId);
          } catch (error) {
            if (context.attempt >= JOBS.importRollback.retry.retryLimit) {
              await this.commits.stopAfterFailure(scope, payload.importJobId, 'rollback');
            }
            throw error;
          }
        },
        giftCardOrderSettle: async (payload, context) => {
          const scope = context.scope;
          if (!scope?.locationId) throw new Error('a gift card order job needs a location scope');
          return this.shop.settle(
            { organisationId: scope.organisationId, locationId: scope.locationId },
            payload.orderId,
          );
        },
      },
      {
        logger: this.logger,
        reporter: this.reporter,
        pollingIntervalSeconds: this.config.pollingIntervalSeconds,
        schedules: false,
        process: 'api',
      },
    );
    await this.runtime.start();
  }

  async onModuleDestroy(): Promise<void> {
    await this.runtime?.stop();
    this.runtime = null;
  }
}
