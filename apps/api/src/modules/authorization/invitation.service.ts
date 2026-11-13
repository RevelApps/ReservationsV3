import { Inject, Injectable } from '@nestjs/common';
import type { AcceptInvitationRequest } from '@guestit/contracts';
import { sql } from 'kysely';
import { Clock } from '../../common/clock';
import type { Database } from '../../database/database';
import { DATABASE } from '../../database/database.module';
import { applyTenantContext, withTenantContext } from '../../database/tenant-context';
import { AuditWriter } from '../audit/audit-writer';
import { AUTH_LIMITS } from '../identity/auth-limits';
import type { ClientMeta } from '../identity/cookies';
import { requireDatabase } from '../identity/database-access';
import { AuthErrors } from '../identity/errors';
import { LinkTokens } from '../identity/link-tokens';
import { passwordViolations } from '../identity/password-policy';
import { RateLimiter } from '../identity/rate-limiter';
import { SecretHasher } from '../identity/secrets';
import { type IssuedSession, SessionService } from '../identity/session.service';

type Outcome =
  | { kind: 'ok'; session: IssuedSession }
  | { kind: 'invalid' }
  | { kind: 'wrong_password' }
  | { kind: 'locked' }
  | { kind: 'policy'; violations: string[] };

const ago = (now: Date, ms: number) => new Date(now.getTime() - ms);

/**
 * Accepting an invitation (block B06; AUTH-004): the link is single-use and
 * valid for 7 days. A new account sets its password here; an existing account
 * confirms its current password — an invitation never replaces the password
 * of an account that has one (register DR-45). Acceptance verifies the email
 * address, activates the membership and signs in. The link is used up only on
 * success, so a typo in the password does not burn it.
 */
@Injectable()
export class InvitationService {
  constructor(
    @Inject(DATABASE) private readonly database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(LinkTokens) private readonly tokens: LinkTokens,
    @Inject(SecretHasher) private readonly hasher: SecretHasher,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
  ) {}

  private get db(): Database {
    return requireDatabase(this.database);
  }

  /**
   * Mints the link for an invitation email. Block B07's sender calls it when it
   * delivers the outbox row (register DR-40); tests call it directly.
   */
  async issueToken(membershipId: string): Promise<string> {
    const { rows } = await sql<{ organisation_id: string }>`
      SELECT organisation_id FROM app_membership_scope(${membershipId})`.execute(this.db);
    const organisationId = rows[0]?.organisation_id;
    if (!organisationId) throw new Error('unknown membership');
    const membership = await withTenantContext(this.db, { organisationId }, (trx) =>
      trx
        .selectFrom('membership')
        .select(['user_id', 'status'])
        .where('id', '=', membershipId)
        .executeTakeFirstOrThrow(),
    );
    if (membership.status !== 'invited') throw new Error('the membership is not a pending invitation');
    return this.tokens.issue(
      membership.user_id,
      'invitation',
      AUTH_LIMITS.invitationTokenMs,
      this.clock.now(),
      membershipId,
    );
  }

  async accept(request: AcceptInvitationRequest, meta: ClientMeta): Promise<IssuedSession> {
    const now = this.clock.now();
    const ipFailures = await this.limiter.count(this.db, 'invitation_accept', ago(now, AUTH_LIMITS.ipWindowMs), {
      ip: meta.ip,
    });
    if (ipFailures >= AUTH_LIMITS.ipFailures) throw AuthErrors.rateLimited();

    const outcome = await this.db.transaction().execute(async (trx): Promise<Outcome> => {
      const failed = async (userId: string | null) => {
        await this.limiter.record(trx, { kind: 'invitation_accept', ip: meta.ip, userId, succeeded: false }, now);
      };
      const token = await this.tokens.find(trx, request.token, 'invitation', now);
      if (!token?.membershipId) {
        await this.hasher.verifyNothing(request.password);
        await failed(null);
        return { kind: 'invalid' };
      }
      const { rows } = await sql<{ organisation_id: string }>`
        SELECT organisation_id FROM app_membership_scope(${token.membershipId})`.execute(trx);
      const organisationId = rows[0]?.organisation_id;
      if (!organisationId) {
        await failed(token.userId);
        return { kind: 'invalid' };
      }
      await applyTenantContext(trx, { organisationId });
      const membership = await trx
        .selectFrom('membership')
        .innerJoin('organisation', 'organisation.id', 'membership.organisation_id')
        .leftJoin('location', 'location.id', 'membership.location_id')
        .select(['membership.id', 'membership.location_id', 'location.archived_at as location_archived_at'])
        .where('membership.id', '=', token.membershipId)
        .where('membership.user_id', '=', token.userId)
        .where('membership.status', '=', 'invited')
        .where('organisation.archived_at', 'is', null)
        .forUpdate('membership')
        .executeTakeFirst();
      const user = await trx
        .selectFrom('user_')
        .select(['id', 'status', 'locked_until', 'email', 'email_verified_at'])
        .where('id', '=', token.userId)
        .forUpdate()
        .executeTakeFirst();
      if (!membership || membership.location_archived_at || !user || user.status !== 'active') {
        await failed(token.userId);
        return { kind: 'invalid' };
      }
      if (user.locked_until !== null && user.locked_until > now) return { kind: 'locked' };
      const accountFailures = await this.limiter.count(
        trx,
        'invitation_accept',
        ago(now, AUTH_LIMITS.accountWindowMs),
        { userId: user.id },
      );
      if (accountFailures >= AUTH_LIMITS.accountFailures) return { kind: 'locked' };

      const credential = await trx
        .selectFrom('password_credential')
        .select('password_hash')
        .where('user_id', '=', user.id)
        .executeTakeFirst();
      if (credential) {
        if (!(await this.hasher.verify(credential.password_hash, request.password))) {
          await failed(user.id);
          return { kind: 'wrong_password' };
        }
      } else {
        const violations = passwordViolations(request.password, user.email);
        if (violations.length > 0) return { kind: 'policy', violations };
        await trx
          .insertInto('password_credential')
          .values({ user_id: user.id, password_hash: await this.hasher.hash(request.password), changed_at: now })
          .execute();
        if (request.name !== undefined) {
          await trx.updateTable('user_').set({ name: request.name }).where('id', '=', user.id).execute();
        }
      }

      // Two simultaneous acceptances: the row lock above makes the second wait, and this finds the link used.
      if (!(await this.tokens.consume(trx, request.token, 'invitation', now))) return { kind: 'invalid' };
      await trx
        .updateTable('user_')
        .set({ email_verified_at: user.email_verified_at ?? now, last_login_at: now })
        .where('id', '=', user.id)
        .execute();
      await trx
        .updateTable('membership')
        .set((eb) => ({ status: 'active', accepted_at: now, version: eb('version', '+', 1) }))
        .where('id', '=', membership.id)
        .execute();
      const session = await this.sessions.open(
        trx,
        {
          userId: user.id,
          authMethod: 'password',
          trustedDeviceId: null,
          activeOrganisationId: organisationId,
          activeLocationId: membership.location_id,
        },
        meta,
        now,
      );
      await this.limiter.record(trx, { kind: 'invitation_accept', ip: meta.ip, userId: user.id, succeeded: true }, now);
      await this.audit.tenant(
        trx,
        {
          organisationId,
          locationId: membership.location_id,
          action: 'auth.invite_accepted',
          actorType: 'staff',
          actorId: user.id,
          entityType: 'membership',
          entityId: membership.id,
          after: { status: 'active', newAccount: !credential },
        },
        now,
      );
      return { kind: 'ok', session };
    });

    switch (outcome.kind) {
      case 'ok':
        return outcome.session;
      case 'invalid':
        throw AuthErrors.tokenInvalid();
      case 'wrong_password':
        throw AuthErrors.invalidCredentials();
      case 'locked':
        throw AuthErrors.rateLimited();
      case 'policy':
        throw AuthErrors.passwordPolicy(outcome.violations);
    }
  }
}
