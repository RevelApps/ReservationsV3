import { createHmac, timingSafeEqual } from 'node:crypto';
import { HttpStatus } from '@nestjs/common';
import { messagingSigningInput } from '@guestit/contracts';
import type { MessagingSetup } from '@guestit/backend';
import { ApiError } from '../../../common/api-error';

/**
 * The messaging providers as the api sees them (block B36; DR-06, DR-100):
 * `MESSAGING_PROVIDER` selects the provider whose webhook is accepted (only
 * `simulated` until DR-06; refused in production) and `MESSAGING_WEBHOOK_SECRET`
 * signs it. Read once from the environment (`messagingFromEnv`).
 */
export const MESSAGING = Symbol('MESSAGING');

export function messagingUnavailable(): ApiError {
  return new ApiError(
    HttpStatus.SERVICE_UNAVAILABLE,
    'server',
    'MESSAGING_UNAVAILABLE',
    'The messaging provider webhook is not available.',
  );
}

/** `v1=<hex>`: HMAC-SHA256 over `<timestamp>.<raw body>` with the webhook secret. */
export function messagingSignature(secret: string, timestamp: string, rawBody: string): string {
  return `v1=${createHmac('sha256', secret).update(messagingSigningInput(timestamp, rawBody)).digest('hex')}`;
}

/** Constant-time comparison of the received signature with the expected one. */
export function messagingSignatureMatches(expected: string, received: string | undefined): boolean {
  if (!received) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(received.trim());
  return a.length === b.length && timingSafeEqual(a, b);
}

export type { MessagingSetup };
