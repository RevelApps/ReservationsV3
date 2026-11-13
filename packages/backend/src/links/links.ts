import { createHash, randomBytes } from 'node:crypto';
import type { Kysely, Transaction } from 'kysely';
import type { DB } from '../database/db.generated.ts';

/**
 * Single-use link tokens (docs/database/DATA-MODEL.md § OneTimeToken): 256
 * random bits, only the SHA-256 hash stored. One implementation for the api
 * (which consumes them) and the worker (which mints them when it sends the
 * email, so a token never rests in clear; register DR-40).
 */

/** A new random token, base64url (43 characters, 256 bits). */
export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

export function sha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

export type LinkPurpose = 'password_reset' | 'email_verification' | 'invitation';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/**
 * How long an emailed link works from the moment it is minted
 * (AUTHENTICATION.md; blocks B05, B06). Email verification has no emailed
 * link yet, so its lifetime is always passed explicitly.
 */
export const LINK_LIFETIMES = {
  /** AUTH-007: 30 minutes. */
  password_reset: 30 * MINUTE,
  /** AUTH-004: 7 days. */
  invitation: 7 * DAY,
} as const;

export type LinkRequest =
  | { userId: string; purpose: keyof typeof LINK_LIFETIMES; lifetimeMs?: number; membershipId?: string | null }
  | { userId: string; purpose: LinkPurpose; lifetimeMs: number; membershipId?: string | null };

/** Stores the hash of a new token and returns the raw token once. An invitation link names its membership. */
export async function mintLinkToken(trx: Kysely<DB> | Transaction<DB>, link: LinkRequest, now: Date): Promise<string> {
  const lifetimeMs = link.lifetimeMs ?? LINK_LIFETIMES[link.purpose as keyof typeof LINK_LIFETIMES];
  const token = newToken();
  await trx
    .insertInto('one_time_token')
    .values({
      user_id: link.userId,
      membership_id: link.membershipId ?? null,
      purpose: link.purpose,
      token_hash: sha256(token),
      created_at: now,
      expires_at: new Date(now.getTime() + lifetimeMs),
    })
    .execute();
  return token;
}
