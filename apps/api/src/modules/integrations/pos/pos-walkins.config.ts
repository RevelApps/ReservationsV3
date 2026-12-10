import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { encryptionKeyFromEnv, openValue, sealValue } from '@guestit/backend';
import { HttpStatus } from '@nestjs/common';
import { posSigningInput } from '@guestit/contracts';
import { ApiError } from '../../../common/api-error';

/**
 * Configuration of the POS walk-in import (block B35; registers DR-03,
 * DR-99): the switch, the provider and the key that protects the signing
 * secrets at rest.
 *
 * - `POS_WALKINS=on` switches the intake and secret issuing on (default off;
 *   the documented `reservations.pos_walkins` production switch). Off, both
 *   answer `503 POS_WALKINS_UNAVAILABLE`; connection records still work.
 * - `POS_WALKINS_PROVIDER=simulated` selects the simulated POS, whose events
 *   are the normalised model itself; refused when NODE_ENV=production (a
 *   real provider's mapper is added once DR-03 verifies its format).
 * - `ENCRYPTION_KEY` (≥ 32 characters) encrypts the secrets (AES-256-GCM).
 *   A new key makes the stored secrets unreadable: issue new ones.
 */
export const POS_WALKINS = Symbol('POS_WALKINS');

export type PosProviderName = 'simulated';

export interface PosWalkInsSetup {
  enabled: boolean;
  provider: PosProviderName | null;
  /** The AES key derived from ENCRYPTION_KEY, or null without it. */
  key: Buffer | null;
}

export function posWalkInsFromEnv(env: Record<string, string | undefined>): PosWalkInsSetup {
  let provider: PosProviderName | null = null;
  if (env.POS_WALKINS_PROVIDER === 'simulated') {
    if (env.NODE_ENV === 'production') {
      throw new Error('POS_WALKINS_PROVIDER=simulated is not allowed in production');
    }
    provider = 'simulated';
  }
  return {
    enabled: env.POS_WALKINS === 'on',
    provider,
    key: encryptionKeyFromEnv(env),
  };
}

/** The intake and secret issuing work only with the switch, a provider and a key. */
export function posAvailable(setup: PosWalkInsSetup): setup is PosWalkInsSetup & {
  provider: PosProviderName;
  key: Buffer;
} {
  return setup.enabled && setup.provider !== null && setup.key !== null;
}

export function posUnavailable(): ApiError {
  return new ApiError(
    HttpStatus.SERVICE_UNAVAILABLE,
    'server',
    'POS_WALKINS_UNAVAILABLE',
    'The POS walk-in import is not available.',
  );
}

/** A new signing secret: 32 random bytes, base64url, prefixed so it is recognisable in a secret store. */
export function newPosSecret(): string {
  return `gpos_${randomBytes(32).toString('base64url')}`;
}

/** Sealing lives once in @guestit/backend (shared with gift card codes, FEAT-025); the same v1 format. */
export const sealSecret = sealValue;
export const openSecret = openValue;

/** `v1=<hex>`: HMAC-SHA256 over `<timestamp>.<raw body>`. */
export function posSignature(secret: string, timestamp: string, rawBody: string): string {
  return `v1=${createHmac('sha256', secret).update(posSigningInput(timestamp, rawBody)).digest('hex')}`;
}

/** Constant-time comparison of a received signature header with the expected one. */
export function signatureMatches(expected: string, received: string | undefined): boolean {
  if (!received) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(received.trim());
  return a.length === b.length && timingSafeEqual(a, b);
}
