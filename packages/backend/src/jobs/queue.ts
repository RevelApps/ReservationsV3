import type { JobScope } from '@guestit/contracts';
import { currentCorrelationId } from '@guestit/observability/node';
import type { Transaction } from 'kysely';
import { fromKysely, type PgBoss } from 'pg-boss';
import type { DB } from '../database/db.generated.ts';
import { type JobKey, type JobPayload, JOBS } from './catalogue.ts';

/** What travels in pg-boss's job data: ids only. */
export interface JobEnvelope {
  scope?: JobScope;
  payload: unknown;
  /** The request or job that caused this one, for tracing across processes. */
  correlationId?: string;
}

type ScopeOf<K extends JobKey> = (typeof JOBS)[K]['scope'];

export type EnqueueRequest<K extends JobKey> = {
  payload: JobPayload<K>;
  /** Drops a second job for the same thing while one is queued or running (`stately` queues). */
  singletonKey?: string;
  startAfter?: Date;
} & (ScopeOf<K> extends 'tenant' ? { scope: JobScope } : { scope?: never });

/**
 * Transactional enqueue (block B07; decision T6), shared by api and worker.
 * The job row is written through the caller's transaction, so it exists
 * exactly when the change that causes it commits: a rolled-back change never
 * runs its job. There is deliberately no way to enqueue outside a transaction.
 */
export class JobQueue {
  constructor(private readonly boss: PgBoss) {}

  async enqueue<K extends JobKey>(trx: Transaction<DB>, key: K, request: EnqueueRequest<K>): Promise<string | null> {
    const definition = JOBS[key];
    const payload = definition.payload.parse(request.payload);
    const envelope: JobEnvelope = { payload };
    if (definition.scope === 'tenant') envelope.scope = (request as { scope: JobScope }).scope;
    const correlationId = currentCorrelationId();
    if (correlationId) envelope.correlationId = correlationId;
    return this.boss.send(definition.name, envelope as unknown as object, {
      db: fromKysely(trx),
      ...(request.singletonKey ? { singletonKey: request.singletonKey } : {}),
      ...(request.startAfter ? { startAfter: request.startAfter } : {}),
    });
  }
}
