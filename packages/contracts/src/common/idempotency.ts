import { z } from 'zod';

/**
 * Every mutation requires an Idempotency-Key header (docs/api/API-CONTRACT.md
 * § Common). Since block B04 the API refuses a mutation without a valid key
 * (400 IDEMPOTENCY_KEY_REQUIRED). Since block B15 the first successful answer
 * is stored for 24 hours per caller and key and replayed for a repeat with the
 * same request (header Idempotent-Replayed: true); the same key with another
 * request is 409 IDEMPOTENCY_MISMATCH, and a repeat while the first is still
 * running is 409 IDEMPOTENCY_IN_PROGRESS. Auth routes take no key (DR-42).
 */
export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key';
export const IDEMPOTENT_REPLAYED_HEADER = 'Idempotent-Replayed';

export const IdempotencyKey = z
  .string()
  .regex(/^[A-Za-z0-9._:-]{8,128}$/, 'idempotency key: 8–128 characters from A–Z, a–z, 0–9, ".", "_", ":", "-"');

export type IdempotencyKey = z.infer<typeof IdempotencyKey>;
