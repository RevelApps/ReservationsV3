import { z } from 'zod';

/**
 * Correlation id carried by every API response (block B02;
 * docs/api/API-CONTRACT.md § Common). The API accepts an incoming value only
 * when it matches RequestId; otherwise it generates a new one. The same value
 * appears as `correlationId` in logs and in the error envelope.
 */
export const REQUEST_ID_HEADER = 'X-Request-Id';

export const RequestId = z
  .string()
  .regex(/^[A-Za-z0-9._:-]{8,128}$/, 'request id: 8–128 characters from A–Z, a–z, 0–9, ".", "_", ":", "-"');

export type RequestId = z.infer<typeof RequestId>;
