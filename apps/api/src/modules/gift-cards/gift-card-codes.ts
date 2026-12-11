import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto';
import { GIFT_CARD_CODE_ALPHABET, GIFT_CARD_CODE_LENGTH } from '@guestit/contracts';
import { openValue, sealValue } from '@guestit/backend';

/**
 * The codes of gift cards (FEAT-025 § 3.2; registers DR-164, DR-168). A code
 * is a bearer secret of 16 characters from a 32-letter alphabet (80 bits).
 *
 * - Lookup: by its HMAC under GIFT_CARD_CODE_SECRET (a key of its own), so a
 *   copy of the database alone cannot test codes.
 * - Voucher: kept sealed (AES-256-GCM under ENCRYPTION_KEY, bound to the card
 *   id) only so the voucher e-mail and PDF can show it again (DR-168). It is
 *   opened for that and nothing else, and never answered by a route after the
 *   sale, logged or audited.
 * - The public link has a separate random token, stored as a plain SHA-256
 *   hash (256 bits need no key).
 */
export class GiftCardCodes {
  private readonly hmacKey: Buffer;

  constructor(
    hmacSecret: string,
    private readonly encryptionKey: Buffer,
  ) {
    if (hmacSecret.length < 32) throw new Error('GIFT_CARD_CODE_SECRET must be at least 32 characters');
    if (encryptionKey.length !== 32) throw new Error('the encryption key must be 32 bytes');
    this.hmacKey = Buffer.from(hmacSecret, 'utf8');
  }

  /** A new code, uniformly drawn (randomInt has no modulo bias). */
  newCode(): string {
    let code = '';
    for (let i = 0; i < GIFT_CARD_CODE_LENGTH; i++) {
      code += GIFT_CARD_CODE_ALPHABET[randomInt(GIFT_CARD_CODE_ALPHABET.length)];
    }
    return code;
  }

  /** The lookup value of a normalised code. */
  hmac(code: string): Buffer {
    return createHmac('sha256', this.hmacKey).update(`gift-card-code.v1.${code}`).digest();
  }

  /** The code sealed for the card with this id. */
  seal(cardId: string, code: string): string {
    return sealValue(this.encryptionKey, cardId, code);
  }

  /** The code of the card, or null when it cannot be opened (another key, tampered, another card). */
  open(cardId: string, sealed: string): string | null {
    return openValue(this.encryptionKey, cardId, sealed);
  }

  /** A new public-link token and its stored hash. */
  newToken(): { token: string; hash: Buffer } {
    const token = randomBytes(32).toString('base64url');
    return { token, hash: voucherTokenHash(token) };
  }
}

/** The stored hash of a public-link token (no key: 256 random bits). */
export function voucherTokenHash(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}
