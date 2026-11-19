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

/**
 * GET /client-config — what the browser apps need from the server's
 * configuration at start (block B26; register DR-107 c). Public: the
 * error-monitoring DSN of the Sentry protocol is meant to be public (it only
 * allows sending events). `errorMonitoring` is null while monitoring is off.
 * The same image runs in staging and production, so this is read at run time,
 * never built into the web bundle.
 */
export const ClientConfig = z.object({
  errorMonitoring: z
    .object({
      dsn: z.string().min(1),
      environment: z.string().nullable(),
      release: z.string().nullable(),
    })
    .nullable(),
});
export type ClientConfig = z.infer<typeof ClientConfig>;
