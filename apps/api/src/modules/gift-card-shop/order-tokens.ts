import { randomBytes } from 'node:crypto';
import { openValue, sealValue, sha256 } from '@guestit/backend';

/**
 * The return-page token of a shop order (FEAT-025 P2): 256 random bits,
 * base64url. Looked up by its SHA-256 hash; also kept sealed (AES-256-GCM
 * under ENCRYPTION_KEY, bound to the order) so a repeated order request with
 * the same Idempotency-Key answers the same token without the token resting in
 * the idempotency store (as the manage link, DR-40).
 */
export class OrderTokens {
  constructor(private readonly encryptionKey: Buffer) {}

  newToken(): { token: string; hash: Buffer } {
    const token = randomBytes(32).toString('base64url');
    return { token, hash: sha256(token) };
  }

  seal(orderId: string, token: string): string {
    return sealValue(this.encryptionKey, binding(orderId), token);
  }

  open(orderId: string, sealed: string): string | null {
    return openValue(this.encryptionKey, binding(orderId), sealed);
  }
}

function binding(orderId: string): string {
  return `gift-card-order:${orderId}`;
}
