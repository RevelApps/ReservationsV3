import { JobScope, type ScopedJobData } from '@guestit/contracts';

/**
 * Background jobs carry an explicit tenant scope (block B04, acceptance 4;
 * docs/multistore/MULTI-TENANT-ARCHITECTURE.md). There is no request context
 * in the worker, so the scope travels in the job data and is checked before
 * the handler runs: a job without a valid scope never starts. pg-boss
 * consumers (block B07) run every handler through runScopedJob.
 */
export class MissingJobScopeError extends Error {
  readonly code = 'JOB_SCOPE_MISSING';
  constructor(readonly jobName: string) {
    super(`job "${jobName}" has no valid tenant scope; it was not started`);
    this.name = 'MissingJobScopeError';
  }
}

export type ScopedJobHandler<P, R> = (job: ScopedJobData<P>) => Promise<R>;

export async function runScopedJob<P, R>(jobName: string, data: unknown, handler: ScopedJobHandler<P, R>): Promise<R> {
  const envelope = data as { scope?: unknown; payload?: unknown } | null | undefined;
  const scope = JobScope.safeParse(envelope?.scope);
  if (!scope.success) throw new MissingJobScopeError(jobName);
  return handler({ scope: scope.data, payload: envelope?.payload as P });
}
