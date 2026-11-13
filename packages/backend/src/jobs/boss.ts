import { PgBoss } from 'pg-boss';
import { deadLetterQueue, type JobDefinition, JOBS } from './catalogue.ts';

/** pg-boss's schema, created by the dbmate migration 20261113190000_pgboss_schema.sql. */
export const PGBOSS_SCHEMA = 'pgboss';

export interface BossOptions {
  connectionString: string;
  /** `producer` (api): enqueue only. `consumer` (worker): runs jobs, schedules and housekeeping. */
  role: 'producer' | 'consumer';
  /** Pool size. */
  max?: number;
}

/**
 * A pg-boss instance that never changes the schema (decision T2): its own
 * migrations are off, it does not create the schema, and at start it only
 * checks that the dbmate migration installed the expected version.
 */
export function createBoss(options: BossOptions): PgBoss {
  const consumer = options.role === 'consumer';
  return new PgBoss({
    connectionString: options.connectionString,
    schema: PGBOSS_SCHEMA,
    migrate: false,
    createSchema: false,
    supervise: consumer,
    schedule: consumer,
    max: options.max ?? (consumer ? 5 : 2),
    application_name: consumer ? 'guestit-worker' : 'guestit-api',
  });
}

/**
 * Creates every queue of the catalogue with its retry and dead-letter policy
 * and brings an existing queue's retry policy up to date. Idempotent (plain
 * inserts and updates, no DDL); api and worker both run it at start, so
 * either can enqueue first.
 */
export async function ensureQueues(boss: PgBoss): Promise<void> {
  for (const definition of Object.values(JOBS) as JobDefinition[]) {
    const dead = deadLetterQueue(definition.name);
    // The dead-letter queue keeps its jobs for 30 days for inspection.
    await boss.createQueue(dead, { retryLimit: 0, retentionSeconds: 30 * 86_400 });
    const retry = {
      retryLimit: definition.retry.retryLimit,
      retryDelay: definition.retry.retryDelay,
      retryBackoff: true,
      expireInSeconds: definition.retry.expireInSeconds,
    };
    await boss.createQueue(definition.name, {
      ...retry,
      retryDelayMax: definition.retry.retryDelayMax,
      policy: definition.policy,
      deadLetter: dead,
    });
    await boss.updateQueue(definition.name, retry);
  }
}
