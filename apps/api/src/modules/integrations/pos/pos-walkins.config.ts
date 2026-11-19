import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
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
  const raw = env.ENCRYPTION_KEY;
  if (raw !== undefined && raw !== '' && raw.length < 32) {
    throw new Error('ENCRYPTION_KEY must be at least 32 characters');
  }
  return {
    enabled: env.POS_WALKINS === 'on',
    provider,
    key: raw ? createHash('sha256').update(raw).digest() : null,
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

/** `v1.<iv>.<tag>.<ciphertext>`, base64url; the connection id is bound as additional data. */
export function sealSecret(key: Buffer, connectionId: string, secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(connectionId));
  const body = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return ['v1', iv, cipher.getAuthTag(), body]
    .map((part) => (typeof part === 'string' ? part : part.toString('base64url')))
    .join('.');
}

/** The secret, or null when the value cannot be opened with this key (another key, tampered, another connection). */
export function openSecret(key: Buffer, connectionId: string, sealed: string): string | null {
  const [version, iv, tag, body] = sealed.split('.');
  if (version !== 'v1' || !iv || !tag || body === undefined) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    decipher.setAAD(Buffer.from(connectionId));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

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
