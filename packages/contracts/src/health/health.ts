import { z } from 'zod';

/** GET /health — liveness, version and commit SHA (block B01). */
export const HealthResponse = z.object({
  status: z.literal('ok'),
  version: z.string().min(1),
  commitSha: z.string().min(1),
});
export type HealthResponse = z.infer<typeof HealthResponse>;

export const DependencyState = z.enum(['up', 'down']);

/** GET /health/ready — 200 when every dependency is reachable, otherwise 503. */
export const ReadinessResponse = z.object({
  status: z.enum(['ready', 'not_ready']),
  checks: z.object({
    database: DependencyState,
  }),
});
export type ReadinessResponse = z.infer<typeof ReadinessResponse>;
