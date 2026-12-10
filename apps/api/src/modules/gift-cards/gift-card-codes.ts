import { createHash, createHmac, randomInt, randomBytes } from 'node:crypto';
import { GIFT_CARD_CODE_ALPHABET, GIFT_CARD_CODE_LENGTH } from '@guestit/contracts';

/**
 * The codes of gift cards (FEAT-025 § 3.2; register DR-164). A code is a
 * bearer secret of 16 characters from a 32-letter alphabet (80 bits). Only its
 * HMAC under GIFT_CARD_CODE_SECRET — a key of its own, never ENCRYPTION_KEY —
 * and its last four characters are stored, so a copy of the database alone
 * cannot test codes. The public link of a card has a separate random token,
 * stored as a plain SHA-256 hash (256 bits need no key).
 */
export class GiftCardCodes {
  private readonly key: Buffer;

  constructor(secret: string) {
    if (secret.length < 32) throw new Error('GIFT_CARD_CODE_SECRET must be at least 32 characters');
    this.key = Buffer.from(secret, 'utf8');
  }

  /** A new code, uniformly drawn (randomInt has no modulo bias). */
  newCode(): string {
    let code = '';
    for (let i = 0; i < GIFT_CARD_CODE_LENGTH; i++)
      code += GIFT_CARD_CODE_ALPHABET[randomInt(GIFT_CARD_CODE_ALPHABET.length)];
    return code;
  }

  /** The lookup value of a normalised code. */
  hmac(code: string): Buffer {
    return createHmac('sha256', this.key).update(`gift-card-code.v1.${code}`).digest();
  }

  /** A new public-link token and its stored hash. */
  newToken(): { token: string; hash: Buffer } {
    const token = randomBytes(32).toString('base64url');
    return { token, hash: createHash('sha256').update(token, 'utf8').digest() };
  }
}
