import { Inject, Injectable } from '@nestjs/common';
import type { Locale, Me } from '@guestit/contracts';
import { sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import type { Database } from '../../database/database';
import { DATABASE } from '../../database/database.module';
import type { DB } from '../../database/db.generated';
import { AuditWriter } from '../audit/audit-writer';
import { EmailOutbox } from '../notifications/email-outbox';
import type { AuthContext } from '../tenancy/request-context';
import { AUTH_LIMITS, lockDuration } from './auth-limits';
import type { ClientMeta } from './cookies';
import { requireDatabase } from './database-access';
import { AuthErrors } from './errors';
import { LinkTokens } from './link-tokens';
import { passwordViolations } from './password-policy';
import { RateLimiter } from './rate-limiter';
import { SecretHasher } from './secrets';
import { type IssuedSession, SessionService, sessionInfo, toPrincipal } from './session.service';
import { GrantReader } from '../authorization/grants';

const ago = (now: Date, ms: number) => new Date(now.getTime() - ms);
const latest = (...dates: (Date | null)[]) =>
  new Date(Math.max(...dates.filter((d): d is Date => d !== null).map((d) => d.getTime())));

/**
 * Password sign-in, sign-out, step-up, PIN setting, password change and reset,
 * email verification (block B05; docs/security/AUTHENTICATION.md).
 *
 * Failures that must leave evidence (attempt counts, locks, audit) are
 * committed first and only then answered with an error — a thrown error would
 * roll the evidence back. No password, PIN or token is ever logged, audited or
 * returned.
 */
@Injectable()
export class AuthService {
  constructor(
    @Inject(DATABASE) private readonly database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(SecretHasher) private readonly hasher: SecretHasher,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(EmailOutbox) private readonly outbox: EmailOutbox,
    @Inject(LinkTokens) private readonly links: LinkTokens,
    @Inject(GrantReader) private readonly grants: GrantReader,
  ) {}

  private get db(): Database {
    return requireDatabase(this.database);
  }

  /**
   * AUTH-001, AUTH-008. One answer (401 INVALID_CREDENTIALS) for an unknown
   * address, a wrong password and a locked, disabled or unverified account,
   * with the same hashing work in every case. 5 failures per account in 15
   * minutes lock it, each further lock longer, and queue an email to the
   * owner. 20 failures per IP in 15 minutes, or the global ceiling, answer 429.
   */
  async login(email: string, password: string, meta: ClientMeta): Promise<IssuedSession> {
    const now = this.clock.now();
    const [ipFailures, recent] = await Promise.all([
      this.limiter.count(this.db, 'login', ago(now, AUTH_LIMITS.ipWindowMs), { ip: meta.ip }),
      this.limiter.count(this.db, 'login', ago(now, 60_000), {}, { failuresOnly: false }),
    ]);
    if (ipFailures >= AUTH_LIMITS.ipFailures || recent >= AUTH_LIMITS.globalLoginsPerMinute) {
      throw AuthErrors.rateLimited();
    }

    const issued = await this.db.transaction().execute(async (trx) => {
      const user = await trx
        .selectFrom('user_')
        .selectAll()
        .where('email', '=', email.trim())
        .forUpdate()
        .executeTakeFirst();
      if (!user) {
        await this.hasher.verifyNothing(password);
        await this.limiter.record(trx, { kind: 'login', ip: meta.ip, succeeded: false }, now);
        await this.audit.platform(
          trx,
          { action: 'auth.login_failed', actorType: 'anonymous', reason: 'unknown_account', ip: meta.ip },
          now,
        );
        return null;
      }

      const credential = await trx
        .selectFrom('password_credential')
        .select('password_hash')
        .where('user_id', '=', user.id)
        .executeTakeFirst();
      const passwordOk = credential
        ? await this.hasher.verify(credential.password_hash, password)
        : await this.hasher.verifyNothing(password);
      const locked = user.locked_until !== null && user.locked_until > now;
      const reason = locked
        ? 'locked'
        : user.status !== 'active'
          ? 'disabled'
          : user.email_verified_at === null
            ? 'unverified'
            : passwordOk
              ? null
              : 'wrong_password';

      if (reason === null) {
        await trx
          .updateTable('user_')
          .set({ failed_login_count: 0, lock_count: 0, locked_until: null, last_login_at: now })
          .where('id', '=', user.id)
          .execute();
        // A password sign-in re-enables PIN switching on every device (DR-18).
        await trx
          .updateTable('pin_failure')
          .set({ failures: 0, disabled_until_password_at: null })
          .where('user_id', '=', user.id)
          .execute();
        const session = await this.sessions.open(trx, { userId: user.id, authMethod: 'password' }, meta, now);
        await this.limiter.record(trx, { kind: 'login', ip: meta.ip, userId: user.id, succeeded: true }, now);
        await this.audit.platform(
          trx,
          {
            action: 'auth.login',
            actorType: 'staff',
            actorId: user.id,
            entityType: 'session',
            entityId: session.row.id,
            ip: meta.ip,
          },
          now,
        );
        return session;
      }

      await this.limiter.record(trx, { kind: 'login', ip: meta.ip, userId: user.id, succeeded: false }, now);
      let lockedUntil: Date | null = null;
      if (reason === 'wrong_password') {
        // Failures since the window start, the last sign-in or the end of the last lock (an
        // attempt at the very instant the lock ended counts; attempts during the lock do not).
        const lockEnded = user.locked_until ? ago(user.locked_until, 1) : null;
        const since = latest(ago(now, AUTH_LIMITS.accountWindowMs), user.last_login_at, lockEnded);
        const failures = await this.limiter.count(trx, 'login', since, { userId: user.id });
        if (failures >= AUTH_LIMITS.accountFailures) {
          lockedUntil = new Date(now.getTime() + lockDuration(user.lock_count));
          await trx
            .updateTable('user_')
            .set({ failed_login_count: 0, lock_count: user.lock_count + 1, locked_until: lockedUntil })
            .where('id', '=', user.id)
            .execute();
          await this.outbox.enqueue(
            trx,
            { userId: user.id, template: 'account_locked', locale: user.locale as 'nl' | 'en' },
            now,
          );
        } else {
          await trx.updateTable('user_').set({ failed_login_count: failures }).where('id', '=', user.id).execute();
        }
      }
      await this.audit.platform(
        trx,
        {
          action: 'auth.login_failed',
          actorType: 'anonymous',
          entityType: 'user',
          entityId: user.id,
          reason,
          ip: meta.ip,
          ...(lockedUntil ? { after: { lockedUntil: lockedUntil.toISOString() } } : {}),
        },
        now,
      );
      return null;
    });
    if (!issued) throw AuthErrors.invalidCredentials();
    return issued;
  }

  async logout(auth: AuthContext): Promise<void> {
    const now = this.clock.now();
    await this.db.transaction().execute(async (trx) => {
      await this.sessions.revoke(trx, auth.session.id, auth.userId, 'logout', now);
      await this.audit.platform(
        trx,
        {
          action: 'auth.logout',
          actorType: 'staff',
          actorId: auth.userId,
          entityType: 'session',
          entityId: auth.session.id,
        },
        now,
      );
    });
  }

  /** AUTH-003: one of the user's own sessions; another user's session is unknown (404). */
  async revokeSession(auth: AuthContext, sessionId: string): Promise<void> {
    const now = this.clock.now();
    const revoked = await this.db.transaction().execute(async (trx) => {
      const done = await this.sessions.revoke(trx, sessionId, auth.userId, 'revoked', now);
      if (done) {
        await this.audit.platform(
          trx,
          {
            action: 'auth.session_revoked',
            actorType: 'staff',
            actorId: auth.userId,
            entityType: 'session',
            entityId: sessionId,
          },
          now,
        );
      }
      return done;
    });
    if (!revoked) throw ApiError.notFound();
  }

  async revokeOtherSessions(auth: AuthContext): Promise<void> {
    const now = this.clock.now();
    await this.db.transaction().execute(async (trx) => {
      const count = await this.sessions.revokeAllForUser(trx, auth.userId, 'revoked', now, auth.session.id);
      await this.audit.platform(
        trx,
        { action: 'auth.session_revoked', actorType: 'staff', actorId: auth.userId, after: { count, allOthers: true } },
        now,
      );
    });
  }

  /** AUTH-009: the password again; sensitive actions are allowed for 10 minutes; the session rotates. */
  async stepUp(auth: AuthContext, password: string, meta: ClientMeta): Promise<IssuedSession> {
    const now = this.clock.now();
    const failures = await this.limiter.count(this.db, 'step_up', ago(now, AUTH_LIMITS.accountWindowMs), {
      userId: auth.userId,
    });
    if (failures >= AUTH_LIMITS.stepUpFailures) throw AuthErrors.rateLimited();

    const issued = await this.db.transaction().execute(async (trx) => {
      const credential = await trx
        .selectFrom('password_credential')
        .select('password_hash')
        .where('user_id', '=', auth.userId)
        .executeTakeFirst();
      const ok = credential
        ? await this.hasher.verify(credential.password_hash, password)
        : await this.hasher.verifyNothing(password);
      await this.limiter.record(trx, { kind: 'step_up', ip: meta.ip, userId: auth.userId, succeeded: ok }, now);
      if (!ok) return null;
      const rotated = await this.sessions.rotate(trx, auth.session.id, { stepUpAt: now }, meta, now);
      if (rotated) {
        await this.audit.platform(
          trx,
          {
            action: 'auth.step_up',
            actorType: 'staff',
            actorId: auth.userId,
            entityType: 'session',
            entityId: rotated.row.id,
          },
          now,
        );
      }
      return rotated;
    });
    if (!issued) throw AuthErrors.invalidCredentials();
    return issued;
  }

  /** AUTH-010: set or change the personal PIN (password sessions only — the guard enforces it). */
  async setPin(auth: AuthContext, pin: string): Promise<void> {
    const now = this.clock.now();
    const pinHash = await this.hasher.hash(pin);
    await this.db.transaction().execute(async (trx) => {
      await trx
        .insertInto('staff_pin')
        .values({ user_id: auth.userId, pin_hash: pinHash, set_at: now })
        .onConflict((oc) => oc.column('user_id').doUpdateSet({ pin_hash: pinHash, set_at: now }))
        .execute();
      await trx
        .updateTable('pin_failure')
        .set({ failures: 0, disabled_until_password_at: null })
        .where('user_id', '=', auth.userId)
        .execute();
      await this.audit.platform(trx, { action: 'auth.pin_set', actorType: 'staff', actorId: auth.userId }, now);
    });
  }

  /**
   * The user's own language (block B16; decision B7; register DR-50): the
   * interface follows it on every device and emails are sent in it. Setting
   * the same value again changes nothing and writes no audit event.
   */
  async setLocale(auth: AuthContext, locale: Locale): Promise<void> {
    const now = this.clock.now();
    await this.db.transaction().execute(async (trx) => {
      const user = await trx
        .selectFrom('user_')
        .select('locale')
        .where('id', '=', auth.userId)
        .forUpdate()
        .executeTakeFirstOrThrow();
      if (user.locale === locale) return;
      await trx.updateTable('user_').set({ locale }).where('id', '=', auth.userId).execute();
      await this.audit.platform(
        trx,
        {
          action: 'auth.locale_changed',
          actorType: 'staff',
          actorId: auth.userId,
          entityType: 'user',
          entityId: auth.userId,
          after: { locale, previous: user.locale },
        },
        now,
      );
    });
  }

  /** AUTH-007: a new password (step-up — the guard enforces it); every session is revoked and a new one opened. */
  async changePassword(auth: AuthContext, newPassword: string, meta: ClientMeta): Promise<IssuedSession> {
    const now = this.clock.now();
    const user = await this.db
      .selectFrom('user_')
      .select('email')
      .where('id', '=', auth.userId)
      .executeTakeFirstOrThrow();
    const violations = passwordViolations(newPassword, user.email);
    if (violations.length > 0) throw AuthErrors.passwordPolicy(violations);
    const passwordHash = await this.hasher.hash(newPassword);
    return this.db.transaction().execute(async (trx) => {
      await this.storePassword(trx, auth.userId, passwordHash, now);
      await this.sessions.revokeAllForUser(trx, auth.userId, 'password_changed', now);
      const session = await this.sessions.open(
        trx,
        {
          userId: auth.userId,
          authMethod: auth.session.authMethod,
          trustedDeviceId: auth.session.trustedDeviceId,
          activeOrganisationId: auth.session.activeOrganisationId,
          activeLocationId: auth.session.activeLocationId,
          stepUpAt: auth.session.stepUpAt,
        },
        meta,
        now,
      );
      await this.audit.platform(
        trx,
        { action: 'auth.password_changed', actorType: 'staff', actorId: auth.userId, ip: meta.ip },
        now,
      );
      return session;
    });
  }

  /**
   * AUTH-007: always accepted (202), whether or not the address exists. For a
   * known, active, verified account the reset email is queued (DR-40); at most
   * three per account per 15 minutes are queued.
   */
  async forgotPassword(email: string, meta: ClientMeta): Promise<void> {
    const now = this.clock.now();
    const window = ago(now, AUTH_LIMITS.accountWindowMs);
    const fromIp = await this.limiter.count(
      this.db,
      'password_forgot',
      window,
      { ip: meta.ip },
      { failuresOnly: false },
    );
    if (fromIp >= AUTH_LIMITS.ipFailures) throw AuthErrors.rateLimited();

    await this.db.transaction().execute(async (trx) => {
      const user = await trx
        .selectFrom('user_')
        .select(['id', 'locale'])
        .where('email', '=', email.trim())
        .where('status', '=', 'active')
        .where('email_verified_at', 'is not', null)
        .executeTakeFirst();
      if (!user) {
        await this.limiter.record(trx, { kind: 'password_forgot', ip: meta.ip, succeeded: false }, now);
        return;
      }
      const recent = await this.limiter.count(
        trx,
        'password_forgot',
        window,
        { userId: user.id },
        { failuresOnly: false },
      );
      await this.limiter.record(trx, { kind: 'password_forgot', ip: meta.ip, userId: user.id, succeeded: true }, now);
      if (recent >= AUTH_LIMITS.forgotPerAccount) return;
      await this.outbox.enqueue(
        trx,
        { userId: user.id, template: 'password_reset', locale: user.locale as 'nl' | 'en' },
        now,
      );
      await this.audit.platform(
        trx,
        {
          action: 'auth.password_reset_requested',
          actorType: 'anonymous',
          entityType: 'user',
          entityId: user.id,
          ip: meta.ip,
        },
        now,
      );
    });
  }

  /** Mints a 30-minute reset token the way the email delivery of block B07 does (`mintLinkToken`); tests use it to get a link without the worker. */
  issuePasswordResetToken(userId: string): Promise<string> {
    return this.links.issue(userId, 'password_reset', AUTH_LIMITS.resetTokenMs, this.clock.now());
  }

  /**
   * AUTH-007: the link works once (an atomic consume — of two simultaneous
   * uses exactly one wins), within 30 minutes, and revokes every session of
   * the user, PIN-based ones included. It also lifts a temporary lock and
   * re-enables PIN switching. A password that fails the policy leaves the
   * link unused.
   */
  async resetPassword(token: string, newPassword: string, meta: ClientMeta): Promise<void> {
    const now = this.clock.now();
    const failures = await this.limiter.count(this.db, 'password_reset', ago(now, AUTH_LIMITS.ipWindowMs), {
      ip: meta.ip,
    });
    if (failures >= AUTH_LIMITS.ipFailures) throw AuthErrors.rateLimited();
    const generic = passwordViolations(newPassword);
    if (generic.length > 0) throw AuthErrors.passwordPolicy(generic);
    const passwordHash = await this.hasher.hash(newPassword);

    const done = await this.db.transaction().execute(async (trx) => {
      const userId = await this.links.consume(trx, token, 'password_reset', now);
      if (!userId) {
        await this.limiter.record(trx, { kind: 'password_reset', ip: meta.ip, succeeded: false }, now);
        return false;
      }
      const user = await trx.selectFrom('user_').select('email').where('id', '=', userId).executeTakeFirstOrThrow();
      const violations = passwordViolations(newPassword, user.email);
      // Thrown inside the transaction: the consume is rolled back and the link stays usable.
      if (violations.length > 0) throw AuthErrors.passwordPolicy(violations);
      await this.storePassword(trx, userId, passwordHash, now);
      await this.sessions.revokeAllForUser(trx, userId, 'password_reset', now);
      await trx
        .updateTable('user_')
        .set({ failed_login_count: 0, lock_count: 0, locked_until: null })
        .where('id', '=', userId)
        .execute();
      await trx
        .updateTable('pin_failure')
        .set({ failures: 0, disabled_until_password_at: null })
        .where('user_id', '=', userId)
        .execute();
      await this.limiter.record(trx, { kind: 'password_reset', ip: meta.ip, userId, succeeded: true }, now);
      await this.audit.platform(
        trx,
        { action: 'auth.password_reset_completed', actorType: 'staff', actorId: userId, ip: meta.ip },
        now,
      );
      return true;
    });
    if (!done) throw AuthErrors.tokenInvalid();
  }

  /** Confirms an address with a single-use link (issued by invitations and registration, later blocks). */
  async verifyEmail(token: string): Promise<void> {
    const now = this.clock.now();
    const done = await this.db.transaction().execute(async (trx) => {
      const userId = await this.links.consume(trx, token, 'email_verification', now);
      if (!userId) return false;
      await trx
        .updateTable('user_')
        .set({ email_verified_at: now })
        .where('id', '=', userId)
        .where('email_verified_at', 'is', null)
        .execute();
      await this.audit.platform(trx, { action: 'auth.email_verified', actorType: 'staff', actorId: userId }, now);
      return true;
    });
    if (!done) throw AuthErrors.tokenInvalid();
  }

  async me(auth: AuthContext): Promise<Me> {
    const [user, grants, trials] = await Promise.all([
      this.db
        .selectFrom('user_')
        .select(['id', 'email', 'name', 'locale'])
        .where('id', '=', auth.userId)
        .executeTakeFirstOrThrow(),
      this.grants.grants(auth.userId),
      // Organisations in a trial, grace or read-only period, for the staff app's banner (block B28a).
      sql<{ organisation_id: string; state: string; trial_ends_at: Date; grace_ends_at: Date }>`
        SELECT organisation_id, state, trial_ends_at, grace_ends_at FROM app_user_trials(${auth.userId})`.execute(
        this.db,
      ),
    ]);
    return {
      user: { id: user.id, email: user.email, name: user.name, locale: user.locale as 'nl' | 'en' },
      session: sessionInfo(auth.session, this.clock.now()),
      // Effective permissions per membership (block B06); the server still decides every action.
      memberships: grants.map((grant) => ({
        membershipId: grant.membershipId,
        scope: grant.organisationId === null ? 'platform' : grant.locationId === null ? 'organisation' : 'location',
        organisationId: grant.organisationId,
        locationId: grant.locationId,
        role: grant.role,
        permissions: [...grant.permissions].sort(),
      })),
      ...(trials.rows.length > 0
        ? {
            trials: trials.rows.map((row) => ({
              organisationId: row.organisation_id,
              state: row.state as NonNullable<Me['trials']>[number]['state'],
              trialEndsAt: new Date(row.trial_ends_at).toISOString(),
              graceEndsAt: new Date(row.grace_ends_at).toISOString(),
            })),
          }
        : {}),
    };
  }

  /** The contract view of a newly issued session. */
  info(issued: IssuedSession) {
    return { csrfToken: issued.csrfToken, session: sessionInfo(toPrincipal(issued.row), this.clock.now()) };
  }

  private async storePassword(trx: Transaction<DB>, userId: string, passwordHash: string, now: Date): Promise<void> {
    await trx
      .insertInto('password_credential')
      .values({ user_id: userId, password_hash: passwordHash, changed_at: now })
      .onConflict((oc) => oc.column('user_id').doUpdateSet({ password_hash: passwordHash, changed_at: now }))
      .execute();
  }
}
