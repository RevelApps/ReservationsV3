import { Inject, Injectable } from '@nestjs/common';
import type { Transaction } from 'kysely';
import type { Database } from '../../database/database';
import { DATABASE } from '../../database/database.module';
import type { DB } from '../../database/db.generated';
import { requireDatabase } from './database-access';
import { newToken, sha256 } from './secrets';

export type LinkPurpose = 'password_reset' | 'email_verification' | 'invitation';

/**
 * Single-use link tokens (docs/database/DATA-MODEL.md § OneTimeToken): 256
 * random bits, only the SHA-256 hash stored. `issue` returns the raw token
 * once — the email sender (block B07, from the outbox; DR-40) calls it at
 * sending time, so the token never rests in clear anywhere.
 * `consume` is one atomic UPDATE: of two simultaneous uses, exactly one wins.
 */
@Injectable()
export class LinkTokens {
  constructor(@Inject(DATABASE) private readonly database: Database | null) {}

  async issue(userId: string, purpose: LinkPurpose, lifetimeMs: number, now: Date): Promise<string> {
    const token = newToken();
    await requireDatabase(this.database)
      .insertInto('one_time_token')
      .values({
        user_id: userId,
        purpose,
        token_hash: sha256(token),
        created_at: now,
        expires_at: new Date(now.getTime() + lifetimeMs),
      })
      .execute();
    return token;
  }

  /** The user id when the token is valid, unused and unexpired; it is used up in the same statement. */
  async consume(trx: Transaction<DB>, token: string, purpose: LinkPurpose, now: Date): Promise<string | null> {
    const row = await trx
      .updateTable('one_time_token')
      .set({ consumed_at: now })
      .where('token_hash', '=', sha256(token))
      .where('purpose', '=', purpose)
      .where('consumed_at', 'is', null)
      .where('expires_at', '>', now)
      .returning('user_id')
      .executeTakeFirst();
    return row?.user_id ?? null;
  }
}
