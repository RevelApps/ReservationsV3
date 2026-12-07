import { Inject, Injectable } from '@nestjs/common';
import type { InviteRequest, Membership } from '@guestit/contracts';
import type { Locale } from '@guestit/contracts';
import { sql } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import type { Database } from '../../database/database';
import { DATABASE } from '../../database/database.module';
import { withTenantContext } from '../../database/tenant-context';
import { AuditWriter } from '../audit/audit-writer';
import { requireDatabase } from '../identity/database-access';
import { SessionService } from '../identity/session.service';
import type { Permission, ScopeTarget } from '../tenancy/access';
import type { RequestContext } from '../tenancy/request-context';
import { AuthorizationErrors } from './errors';
import { GrantReader, permissionsAt } from './grants';
import { MembershipWriter } from './membership-writer';

/**
 * Team management (block B06; AUTH-004, AUTH-005, AUTH-006). The access guard
 * has already checked user.manage and the step-up. Here:
 * - the role ceiling (register DR-46): a caller grants or removes only a role
 *   whose permissions they hold themselves at that scope, and only where they
 *   reach (an organisation-wide membership needs organisation-wide reach);
 * - the last administrator (register DR-47): the organisation always keeps one
 *   active organisation-wide `organisation_admin`;
 * - a revocation takes effect at once: permissions are read on every request,
 *   and the user's sessions bound to the organisation end.
 */
@Injectable()
export class MembershipService {
  constructor(
    @Inject(DATABASE) private readonly database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(GrantReader) private readonly grants: GrantReader,
    @Inject(MembershipWriter) private readonly writer: MembershipWriter,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
  ) {}

  private get db(): Database {
    return requireDatabase(this.database);
  }

  async invite(ctx: RequestContext, request: InviteRequest): Promise<Membership> {
    const organisationId = ctx.scope.organisationId;
    const locationId = request.locationId ?? null;
    // Where the caller reaches with user.manage: a location outside it is not theirs to see.
    if (locationId !== null && ctx.reach !== 'all' && !ctx.reach.includes(locationId)) throw ApiError.notFound();
    if (locationId === null && ctx.reach !== 'all') throw AuthorizationErrors.roleNotGrantable();
    const target: ScopeTarget = { organisationId, ...(locationId ? { locationId } : {}) };
    const held = permissionsAt(await this.grants.grants(ctx.userId), target);
    const now = this.clock.now();

    return withTenantContext(this.db, { organisationId }, async (trx) => {
      let defaultLanguage: Locale = 'nl';
      if (locationId !== null) {
        const location = await trx
          .selectFrom('location')
          .select(['id', 'default_language'])
          .where('id', '=', locationId)
          .where('organisation_id', '=', organisationId)
          .where('archived_at', 'is', null)
          .executeTakeFirst();
        if (!location) throw ApiError.notFound();
        defaultLanguage = location.default_language as Locale;
      }
      const role = await this.writer.findRole(trx, organisationId, request.roleKey);
      if (!role) throw AuthorizationErrors.unknownRole();
      if (!this.writer.fits(role, locationId)) throw AuthorizationErrors.roleScope();
      if (!within(role.permissions, held)) throw AuthorizationErrors.roleNotGrantable();
      return this.writer.invite(
        trx,
        {
          organisationId,
          locationId,
          role,
          email: request.email,
          name: request.name,
          // FEAT-019 item 1: a new person starts in the location's default language unless the inviter chose one.
          locale: request.locale ?? defaultLanguage,
          invitedBy: ctx.userId,
        },
        now,
      );
    });
  }

  /** Revokes a membership or a pending invitation. Repeating it changes nothing. */
  async revoke(ctx: RequestContext, membershipId: string): Promise<void> {
    const organisationId = ctx.scope.organisationId;
    const now = this.clock.now();

    await withTenantContext(this.db, { organisationId }, async (trx) => {
      // Membership changes of one organisation run one at a time, so two
      // administrators cannot remove each other in the same instant.
      await sql`SELECT id FROM organisation WHERE id = ${organisationId} FOR UPDATE`.execute(trx);
      // The caller's own grants are read after the lock (register DR-80): a
      // removal committed while this request waited is seen, and a caller who
      // has just lost their scope gets 404 like any out-of-scope request.
      const held = permissionsAt(await this.grants.grants(ctx.userId), ctx.scope);
      if (!held.has('user.manage')) throw ApiError.notFound();
      const membership = await trx
        .selectFrom('membership')
        .innerJoin('role', 'role.id', 'membership.role_id')
        .select([
          'membership.id',
          'membership.user_id',
          'membership.location_id',
          'membership.role_id',
          'membership.status',
          'role.key as role_key',
          'role.system as role_system',
        ])
        .where('membership.id', '=', membershipId)
        .forUpdate('membership')
        .executeTakeFirst();
      if (!membership) throw ApiError.notFound();
      if (membership.status === 'revoked') return;

      const rolePermissions = await trx
        .selectFrom('role_permission')
        .select('permission_key')
        .where('role_id', '=', membership.role_id)
        .execute();
      if (
        !within(
          rolePermissions.map((row) => row.permission_key as Permission),
          held,
        )
      ) {
        throw AuthorizationErrors.roleNotGrantable();
      }

      const isAdministrator =
        membership.status === 'active' &&
        membership.role_key === 'organisation_admin' &&
        membership.role_system &&
        membership.location_id === null;
      if (isAdministrator) {
        const others = await trx
          .selectFrom('membership')
          .innerJoin('role', 'role.id', 'membership.role_id')
          .innerJoin('user_', 'user_.id', 'membership.user_id')
          .select((eb) => eb.fn.countAll<string>().as('count'))
          .where('membership.organisation_id', '=', organisationId)
          .where('membership.id', '<>', membership.id)
          .where('membership.status', '=', 'active')
          .where('membership.location_id', 'is', null)
          .where('role.key', '=', 'organisation_admin')
          .where('role.system', '=', true)
          .where('user_.status', '=', 'active')
          .executeTakeFirstOrThrow();
        if (Number(others.count) === 0) throw AuthorizationErrors.lastAdministrator();
      }

      await trx
        .updateTable('membership')
        .set((eb) => ({ status: 'revoked', revoked_at: now, revoked_by: ctx.userId, version: eb('version', '+', 1) }))
        .where('id', '=', membership.id)
        .execute();
      const sessionsEnded =
        membership.status === 'active'
          ? await this.sessions.revokeForOrganisation(
              trx,
              membership.user_id,
              organisationId,
              'membership_revoked',
              now,
            )
          : 0;
      await this.audit.tenant(
        trx,
        {
          organisationId,
          locationId: membership.location_id,
          action: 'auth.membership_revoked',
          actorType: 'staff',
          actorId: ctx.userId,
          entityType: 'membership',
          entityId: membership.id,
          before: { status: membership.status, role: membership.role_key },
          after: { status: 'revoked', sessionsEnded },
        },
        now,
      );
    });
  }
}

function within(required: readonly Permission[], held: ReadonlySet<Permission>): boolean {
  return required.every((permission) => held.has(permission));
}
