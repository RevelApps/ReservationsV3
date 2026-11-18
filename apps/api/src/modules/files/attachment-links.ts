import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Short-lived download links (block B30; FEAT-005 P2; acceptance 4). A link
 * names the attachment, the user it was issued to and its expiry, signed
 * with ATTACHMENT_LINK_SECRET (a key of its own; ENCRYPTION_KEY is for
 * integration credentials). Stateless, so a browser may fetch an image or a
 * PDF more than once while the link works. The content endpoint checks the
 * signature, the expiry and that the signed-in user is the one the link was
 * issued to, and still checks reservation.read and the scan status itself.
 */
export interface LinkClaims {
  attachmentId: string;
  userId: string;
  /** Epoch seconds. */
  expiresAt: number;
}

export class AttachmentLinks {
  private readonly key: Buffer;

  constructor(secret: string) {
    if (secret.length < 32) throw new Error('ATTACHMENT_LINK_SECRET must be at least 32 characters');
    this.key = Buffer.from(secret, 'utf8');
  }

  sign(claims: LinkClaims): string {
    const body = `${claims.attachmentId}.${claims.userId}.${claims.expiresAt}`;
    return `${claims.expiresAt}.${this.mac(body)}`;
  }

  /** True when the token was issued for this attachment and user and has not expired. */
  verify(token: string, attachmentId: string, userId: string, nowSeconds: number): boolean {
    const match = /^(\d{1,12})\.([A-Za-z0-9_-]{43})$/.exec(token);
    if (!match) return false;
    const expiresAt = Number(match[1]);
    if (expiresAt <= nowSeconds) return false;
    const expected = Buffer.from(this.mac(`${attachmentId}.${userId}.${expiresAt}`));
    const given = Buffer.from(match[2]!);
    return expected.length === given.length && timingSafeEqual(expected, given);
  }

  private mac(body: string): string {
    return createHmac('sha256', this.key).update(`attachment-link.v1.${body}`).digest('base64url');
  }
}
