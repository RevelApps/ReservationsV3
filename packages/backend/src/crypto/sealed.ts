import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/**
 * Values kept encrypted at rest under ENCRYPTION_KEY (AES-256-GCM), for the
 * api and the worker alike: the POS signing secrets (block B35; DR-99 b) and
 * the gift card codes (FEAT-025; DR-168). The record's id is bound as
 * additional data, so a sealed value copied to another record does not open.
 * A new key makes every sealed value unreadable.
 */

/** The AES key derived from ENCRYPTION_KEY; null without one; a key under 32 characters is refused. */
export function encryptionKeyFromEnv(env: Record<string, string | undefined>): Buffer | null {
  const raw = env.ENCRYPTION_KEY;
  if (raw === undefined || raw === '') return null;
  if (raw.length < 32) throw new Error('ENCRYPTION_KEY must be at least 32 characters');
  return createHash('sha256').update(raw).digest();
}

/** `v1.<iv>.<tag>.<ciphertext>`, base64url; `boundTo` (the record id) is the additional data. */
export function sealValue(key: Buffer, boundTo: string, value: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(boundTo));
  const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return ['v1', iv, cipher.getAuthTag(), body]
    .map((part) => (typeof part === 'string' ? part : part.toString('base64url')))
    .join('.');
}

/** The value, or null when it cannot be opened with this key (another key, tampered, another record). */
export function openValue(key: Buffer, boundTo: string, sealed: string): string | null {
  const [version, iv, tag, body] = sealed.split('.');
  if (version !== 'v1' || !iv || !tag || body === undefined) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    decipher.setAAD(Buffer.from(boundTo));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
