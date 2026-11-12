import { z } from 'zod';

/**
 * Uniform error envelope (docs/api/API-CONTRACT.md § Common).
 * Codes are stable English identifiers; messages are translated in the client.
 */
export const ErrorType = z.enum(['validation', 'conflict', 'auth', 'not_found', 'rate_limit', 'server']);

export const ErrorDetail = z.object({
  field: z.string(),
  code: z.string(),
});

export const ErrorEnvelope = z.object({
  error: z.object({
    type: ErrorType,
    code: z.string(),
    message: z.string(),
    details: z.array(ErrorDetail).optional(),
    correlationId: z.string().optional(),
  }),
});

export type ErrorEnvelope = z.infer<typeof ErrorEnvelope>;
