import { z } from 'zod';

/**
 * Every mutation requires an Idempotency-Key header (docs/api/API-CONTRACT.md
 * § Common). Since block B04 the API refuses a mutation without a valid key
 * (400 IDEMPOTENCY_KEY_REQUIRED); storing keys and replaying the first answer
 * for 24 hours arrives with the idempotency middleware in block B15
 * (register DR-35).
 */
export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key';

export const IdempotencyKey = z
  .string()
  .regex(/^[A-Za-z0-9._:-]{8,128}$/, 'idempotency key: 8–128 characters from A–Z, a–z, 0–9, ".", "_", ":", "-"');

export type IdempotencyKey = z.infer<typeof IdempotencyKey>;
