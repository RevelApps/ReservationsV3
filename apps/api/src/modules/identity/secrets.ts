import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';

/**
 * Proven primitives only (docs/security/AUTHENTICATION.md: no home-grown
 * cryptography). Passwords and PINs: Argon2id. Session, CSRF, device and link
 * tokens: 256 random bits, stored as SHA-256 hashes (a hash of a high-entropy
 * random value needs no slow hash). Comparisons are constant-time.
 */

/** A new random token, base64url (43 characters, 256 bits). */
export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

export function sha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

/** Constant-time comparison of a presented token with a stored hash. */
export function matchesHash(presented: string | undefined | null, storedHash: Buffer): boolean {
  if (!presented) return false;
  const candidate = sha256(presented);
  return candidate.length === storedHash.length && timingSafeEqual(candidate, storedHash);
}

/**
 * OWASP's Argon2id baseline (19 MiB, 2 iterations, 1 lane). Algorithm 2 is
 * Argon2id in @node-rs/argon2 (its enum is a const enum, not importable here).
 */
export const ARGON2ID = { algorithm: 2, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

@Injectable()
export class SecretHasher {
  /** Verifies against this when the account does not exist, so timing does not reveal it. */
  private readonly dummy = hash('guestit-no-such-account', ARGON2ID);

  hash(secret: string): Promise<string> {
    return hash(secret, ARGON2ID);
  }

  async verify(storedHash: string, secret: string): Promise<boolean> {
    try {
      return await verify(storedHash, secret);
    } catch {
      return false;
    }
  }

  /** Spends the same work as a real verification and always fails. */
  async verifyNothing(secret: string): Promise<false> {
    await this.verify(await this.dummy, secret);
    return false;
  }
}
