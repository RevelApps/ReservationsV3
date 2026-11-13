import { z } from 'zod';

/**
 * Every background job carries an explicit tenant scope (block B04,
 * acceptance 4; docs/multistore/MULTI-TENANT-ARCHITECTURE.md). The worker
 * refuses to start a job whose data has no valid scope; pg-boss and the
 * transactional enqueue arrive in block B07 and use this shape.
 */
export const JobScope = z.strictObject({
  organisationId: z.uuid(),
  locationId: z.uuid().optional(),
});
export type JobScope = z.infer<typeof JobScope>;

export const ScopedJobData = z.object({
  scope: JobScope,
  payload: z.unknown(),
});
export type ScopedJobData<P = unknown> = { scope: JobScope; payload: P };
