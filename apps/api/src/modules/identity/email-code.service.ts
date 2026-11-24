import { Inject, Injectable } from '@nestjs/common';
import type { EmailCodeChallenge, EmailCodeRequest, EmailCodeVerify } from '@guestit/contracts';
import { sql } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import type { Database } from '../../database/database';
import { DATABASE } from '../../database/database.module';
import { AuditWriter } from '../audit/audit-writer';
import { EmailOutbox } from '../notifications/email-outbox';
import type { AuthContext } from '../tenancy/request-context';
import type { ClientMeta } from './cookies';
import { requireDatabase } from './database-access';
import { AuthErrors } from './errors';
import { RateLimiter } from './rate-limiter';
import { matchesHash, newToken, SecretHasher, sha256 } from './secrets';
import { SessionService } from './session.service';

const MINUTE = 60_000;
export const EMAIL_CODE_LIMITS = {
  ttl: 10 * MINUTE,
  resend: MINUTE,
  remember: 7 * 86_400_000,
  temporary: 12 * 3_600_000,
};
export const codeInvalid = () => new ApiError(401, 'auth', 'CODE_INVALID', 'The code is invalid, used or expired.');

/** Browser-bound email proof. Row locks make attempt limits and consumption atomic. */
@Injectable()
export class EmailCodeService {
  constructor(
    @Inject(DATABASE) private readonly database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(SecretHasher) private readonly hasher: SecretHasher,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(EmailOutbox) private readonly outbox: EmailOutbox,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
  ) {}

  async request(
    input: EmailCodeRequest,
    meta: ClientMeta,
    auth?: AuthContext,
  ): Promise<{ challenge: EmailCodeChallenge; browserToken: string }> {
    const db = requireDatabase(this.database);
    const now = this.clock.now();
    const browserToken = newToken();
    const expiresAt = new Date(now.getTime() + EMAIL_CODE_LIMITS.ttl);
    const row = await db.transaction().execute(async (trx) => {
      // Across API instances: serialize the short request/count transaction.
      await sql`SELECT pg_advisory_xact_lock(20261123, 1)`.execute(trx);
      const recent = new Date(now.getTime() - 15 * MINUTE);
      const ipCount = await this.limiter.count(
        trx,
        'email_code_request',
        recent,
        { ip: meta.ip },
        { failuresOnly: false },
      );
      const globalCount = await this.limiter.count(
        trx,
        'email_code_request',
        new Date(now.getTime() - MINUTE),
        {},
        { failuresOnly: false },
      );
      if (ipCount >= 20 || globalCount >= 600) throw AuthErrors.rateLimited();
      let query = trx
        .selectFrom('user_')
        .select(['id', 'email', 'locale', 'status', 'email_verified_at', 'locked_until']);
      query = auth ? query.where('id', '=', auth.userId) : query.where('email', '=', input.email.trim().toLowerCase());
      const user = await query.executeTakeFirst();
      const emailHash = sha256(user?.email.toLowerCase() ?? input.email.trim().toLowerCase());
      const previous = await trx
        .selectFrom('email_code_challenge')
        .select(['created_at'])
        .where('email_hash', '=', emailHash)
        .where('created_at', '>', recent)
        .orderBy('created_at', 'desc')
        .execute();
      const eligible =
        user?.status === 'active' && user.email_verified_at && (!user.locked_until || user.locked_until <= now);
      const send =
        eligible &&
        previous.length < 3 &&
        (!previous[0] || now.getTime() - previous[0].created_at.getTime() >= EMAIL_CODE_LIMITS.resend);
      // Silent address limiting and phantom rows keep eligibility private. An
      // unauthenticated request cannot revoke another browser's outstanding code.
      const created = await trx
        .insertInto('email_code_challenge')
        .values({
          user_id: send ? user.id : null,
          session_id: auth?.session.id ?? null,
          email_hash: emailHash,
          browser_hash: sha256(browserToken),
          purpose: auth ? 'step_up' : 'login',
          persistent: input.remember,
          created_at: now,
          expires_at: expiresAt,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await this.limiter.record(trx, { kind: 'email_code_request', ip: meta.ip, succeeded: true }, now);
      if (send)
        await this.outbox.enqueue(
          trx,
          { userId: user.id, template: 'login_code', locale: user.locale as 'nl' | 'en', challengeId: created.id },
          now,
        );
      return created;
    });
    return {
      browserToken,
      challenge: {
        challengeId: row.id,
        expiresAt: expiresAt.toISOString(),
        resendAt: new Date(now.getTime() + EMAIL_CODE_LIMITS.resend).toISOString(),
      },
    };
  }

  async verify(input: EmailCodeVerify, browserToken: string | undefined, meta: ClientMeta, auth?: AuthContext) {
    const db = requireDatabase(this.database);
    const now = this.clock.now();
    // Reserve an attempt before expensive Argon2 work, including unknown ids.
    await db.transaction().execute(async (trx) => {
      await sql`SELECT pg_advisory_xact_lock(20261123, 2)`.execute(trx);
      const count = await this.limiter.count(
        trx,
        'email_code_verify',
        new Date(now.getTime() - 15 * MINUTE),
        { ip: meta.ip },
        { failuresOnly: false },
      );
      const globalCount = await this.limiter.count(
        trx,
        'email_code_verify',
        new Date(now.getTime() - MINUTE),
        {},
        { failuresOnly: false },
      );
      if (count >= 30 || globalCount >= 600) throw AuthErrors.rateLimited();
      await this.limiter.record(trx, { kind: 'email_code_verify', ip: meta.ip, succeeded: false }, now);
    });
    const result = await db.transaction().execute(async (trx) => {
      const row = await trx
        .selectFrom('email_code_challenge')
        .selectAll()
        .where('id', '=', input.challengeId)
        .forUpdate()
        .executeTakeFirst();
      const bound =
        row &&
        matchesHash(browserToken, row.browser_hash) &&
        row.purpose === (auth ? 'step_up' : 'login') &&
        row.session_id === (auth?.session.id ?? null);
      if (!bound || row.consumed_at || row.expires_at <= now || row.attempts >= 5) {
        await this.hasher.verifyNothing(input.loginCode);
        return null;
      }
      const valid = row.code_hash
        ? await this.hasher.verify(row.code_hash, input.loginCode)
        : await this.hasher.verifyNothing(input.loginCode);
      await trx
        .updateTable('email_code_challenge')
        .set({ attempts: row.attempts + 1 })
        .where('id', '=', row.id)
        .execute();
      if (!valid || !row.user_id) return null;
      const user = await trx
        .selectFrom('user_')
        .selectAll()
        .where('id', '=', row.user_id)
        .forUpdate()
        .executeTakeFirst();
      if (
        !user ||
        user.status !== 'active' ||
        !user.email_verified_at ||
        (user.locked_until && user.locked_until > now) ||
        (auth && user.id !== auth.userId)
      )
        return null;
      await trx.updateTable('email_code_challenge').set({ consumed_at: now }).where('id', '=', row.id).execute();
      const issued = auth
        ? await this.sessions.rotate(trx, auth.session.id, { stepUpAt: now }, meta, now)
        : await this.sessions.open(
            trx,
            {
              userId: user.id,
              authMethod: 'email',
              persistent: row.persistent,
              absoluteExpiresAt: new Date(
                now.getTime() + (row.persistent ? EMAIL_CODE_LIMITS.remember : EMAIL_CODE_LIMITS.temporary),
              ),
            },
            meta,
            now,
          );
      if (!issued) return null;
      await trx.updateTable('user_').set({ last_login_at: now }).where('id', '=', user.id).execute();
      if (!auth)
        await trx
          .updateTable('pin_failure')
          .set({ failures: 0, disabled_until_password_at: null })
          .where('user_id', '=', user.id)
          .execute();
      await this.audit.platform(
        trx,
        {
          action: auth ? 'auth.step_up' : 'auth.login',
          actorType: 'staff',
          actorId: user.id,
          ip: meta.ip,
          after: { method: 'email' },
        },
        now,
      );
      return issued;
    });
    // Throw after commit: failed attempts must not roll back.
    if (!result) throw codeInvalid();
    return result;
  }
}
