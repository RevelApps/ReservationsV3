import { Global, Inject, Module, type OnModuleDestroy } from '@nestjs/common';
import { createBoss, ensureQueues, JobQueue } from '@guestit/backend';
import type { Logger } from '@guestit/observability/node';
import type { PgBoss } from 'pg-boss';
import { LOGGER } from '../../observability/observability.module';

/** The connection string of the job producer (the application login, like the database pool). */
export const JOBS_CONNECTION = Symbol('JOBS_CONNECTION');
export const JOB_BOSS = Symbol('JOB_BOSS');

/**
 * Transactional enqueue for the api (block B07; decision T6). The api only
 * produces jobs: its pg-boss instance runs no workers, schedules or
 * housekeeping (the worker does) and never touches the schema (the import
 * jobs of block B25 have their own consumer, ImportJobsRunner). Without
 * DATABASE_URL there is no queue, exactly like the database pool.
 */
@Global()
@Module({
  providers: [
    { provide: JOBS_CONNECTION, useFactory: (): string | null => process.env.DATABASE_URL ?? null },
    {
      provide: JOB_BOSS,
      inject: [JOBS_CONNECTION, LOGGER],
      useFactory: async (connectionString: string | null, logger: Logger): Promise<PgBoss | null> => {
        if (!connectionString) return null;
        const boss = createBoss({ connectionString, role: 'producer' });
        boss.on('error', (error) =>
          logger.error('job producer error', { operation: 'job.producer', outcome: 'error', err: error }),
        );
        await boss.start();
        await ensureQueues(boss);
        return boss;
      },
    },
    {
      provide: JobQueue,
      inject: [JOB_BOSS],
      useFactory: (boss: PgBoss | null): JobQueue | null => (boss ? new JobQueue(boss) : null),
    },
  ],
  exports: [JobQueue, JOBS_CONNECTION],
})
export class JobsModule implements OnModuleDestroy {
  constructor(@Inject(JOB_BOSS) private readonly boss: PgBoss | null) {}

  async onModuleDestroy(): Promise<void> {
    await this.boss?.stop({ graceful: false, timeout: 5_000 });
  }
}
