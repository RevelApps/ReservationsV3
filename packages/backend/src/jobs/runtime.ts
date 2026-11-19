import { JobScope } from '@guestit/contracts';
import {
  type ErrorReporter,
  type Logger,
  newCorrelationId,
  runWithCorrelationId,
  scrubText,
} from '@guestit/observability/node';
import type { Job, PgBoss } from 'pg-boss';
import {
  type ApiJobKey,
  deadLetterQueue,
  type JobDefinition,
  type JobKey,
  type JobPayload,
  jobProcess,
  JOBS,
  type WorkerJobKey,
} from './catalogue.ts';
import { ensureQueues } from './boss.ts';
import type { JobEnvelope } from './queue.ts';
import { MissingJobScopeError } from './scoped-job.ts';

export interface JobContext {
  jobId: string;
  /** 0 for the first run. */
  attempt: number;
  /** Tenant jobs only: the validated scope (block B04). */
  scope?: JobScope;
}

export type JobHandler<K extends JobKey> = (payload: JobPayload<K>, context: JobContext) => Promise<unknown>;
/** The worker's handlers: every job but the api's (block B25). */
export type JobHandlers = { [K in WorkerJobKey]: JobHandler<K> };
/** The api's handlers (block B25; register DR-103 a). */
export type ApiJobHandlers = { [K in ApiJobKey]: JobHandler<K> };

/** Counts per queue since start (job metrics; each run is also one structured log line). */
export interface JobCounts {
  completed: number;
  failed: number;
  deadLettered: number;
}

export interface RuntimeOptions {
  logger: Logger;
  reporter: ErrorReporter;
  /** How often idle workers look for jobs, seconds (pg-boss minimum 0.5). */
  pollingIntervalSeconds?: number;
  /** Register the cron schedules of the catalogue (off in tests that trigger jobs themselves). */
  schedules?: boolean;
  /** Which process this runtime serves: only its own jobs are registered (default: the worker). */
  process?: 'worker' | 'api';
}

/**
 * The worker side of the job system (block B07): creates the queues of the
 * catalogue with their retry and dead-letter policy, registers the
 * schedules and runs every job through one wrapper — its own correlation
 * id, the scope check for tenant jobs, payload validation, one log line per
 * run, and an alert when a job lands in its dead-letter queue.
 * Handlers must be idempotent: a job runs at least once.
 */
export class JobRuntime {
  private readonly counts = new Map<string, JobCounts>();

  constructor(
    private readonly boss: PgBoss,
    private readonly handlers: JobHandlers | ApiJobHandlers,
    private readonly options: RuntimeOptions,
  ) {}

  async start(): Promise<void> {
    this.boss.on('error', (error) => this.options.reporter.captureException(error, { operation: 'job.runtime' }));
    await this.boss.start();
    await ensureQueues(this.boss);
    for (const key of Object.keys(JOBS) as JobKey[]) {
      const definition: JobDefinition = JOBS[key];
      if (jobProcess(definition) !== (this.options.process ?? 'worker')) continue;
      if (definition.schedule && this.options.schedules !== false) {
        await this.boss.schedule(definition.name, definition.schedule, { payload: {} }, { tz: 'UTC' });
      }
      const polling = { pollingIntervalSeconds: this.options.pollingIntervalSeconds ?? 2, batchSize: 1 };
      await this.boss.work(definition.name, polling, (jobs: Job<JobEnvelope>[]) => this.run(key, definition, jobs[0]!));
      await this.boss.work(deadLetterQueue(definition.name), polling, (jobs: Job<JobEnvelope>[]) =>
        this.alert(definition, jobs[0]!),
      );
    }
    this.options.logger.info('job runtime started', { operation: 'job.runtime', outcome: 'started' });
  }

  async stop(): Promise<void> {
    await this.boss.stop({ graceful: true, timeout: 10_000 });
  }

  metrics(): Record<string, JobCounts> {
    return Object.fromEntries(this.counts);
  }

  private count(name: string, outcome: keyof JobCounts): void {
    const current = this.counts.get(name) ?? { completed: 0, failed: 0, deadLettered: 0 };
    current[outcome] += 1;
    this.counts.set(name, current);
  }

  private run<K extends JobKey>(key: K, definition: JobDefinition, job: Job<JobEnvelope>): Promise<unknown> {
    const correlationId = job.data?.correlationId ?? newCorrelationId();
    return runWithCorrelationId(correlationId, async () => {
      const started = Date.now();
      const fields = { operation: `job.${definition.name}`, jobId: job.id, attempt: job.retryCount };
      try {
        const context: JobContext = { jobId: job.id, attempt: job.retryCount };
        if (definition.scope === 'tenant') {
          const scope = JobScope.safeParse(job.data?.scope);
          if (!scope.success) throw new MissingJobScopeError(definition.name);
          context.scope = scope.data;
        }
        const payload = definition.payload.parse(job.data?.payload) as JobPayload<K>;
        const handler = (this.handlers as Partial<Record<JobKey, JobHandler<K>>>)[key]!;
        const result = await handler(payload, context);
        this.count(definition.name, 'completed');
        this.options.logger.info('job completed', {
          ...fields,
          outcome: 'completed',
          durationMs: Date.now() - started,
        });
        return result;
      } catch (error) {
        this.count(definition.name, 'failed');
        // Error texts may carry addresses or ids from a provider: scrubbed, never the raw error.
        this.options.logger.warn('job failed', {
          ...fields,
          outcome: 'failed',
          durationMs: Date.now() - started,
          errorName: error instanceof Error ? error.name : 'unknown',
          errorMessage: scrubText(error instanceof Error ? error.message : String(error)),
        });
        throw error;
      }
    });
  }

  private alert(definition: JobDefinition, job: Job<JobEnvelope>): Promise<void> {
    return runWithCorrelationId(job.data?.correlationId ?? newCorrelationId(), () => {
      this.count(definition.name, 'deadLettered');
      const error = new Error(`job ${definition.name} failed after all retries and was moved to its dead-letter queue`);
      error.name = 'JobDeadLettered';
      this.options.reporter.captureException(error, { operation: `job.${definition.name}.dead_letter` });
      this.options.logger.error('job dead-lettered', {
        operation: `job.${definition.name}`,
        outcome: 'dead_letter',
        jobId: job.id,
        alert: true,
      });
      return Promise.resolve();
    });
  }
}
