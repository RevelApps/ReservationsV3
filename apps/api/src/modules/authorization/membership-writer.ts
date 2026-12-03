import { Inject, Injectable } from '@nestjs/common';
import { type Membership, PermissionKey, type Locale } from '@guestit/contracts';
import { sql, type Transaction } from 'kysely';
import { mapDatabaseError } from '../../common/database-errors';
import type { DB } from '../../database/db.generated';
import { AuditWriter } from '../audit/audit-writer';
import { EmailOutbox } from '../notifications/email-outbox';
import type { Permission } from '../tenancy/access';
import type { RoleScopeType } from './grants';

export interface GrantableRole {
  id: string;
  key: string;
  name: string;
  scopeType: Exclude<RoleScopeType, 'platform'>;
  permissions: Permission[];
}

export interface Invitation {
  organisationId: string;
  locationId: string | null;
  role: GrantableRole;
  email: string;
  /** Used only when the address has no account yet. */
  name: string;
  locale: Locale;
  /** null: the system (the owner invitation of onboarding). */
  invitedBy: string | null;
}

type MembershipRow = {
  id: string;
  user_id: string;
  organisation_id: string;
  location_id: string | null;
  status: string;
  invited_at: Date | null;
  accepted_at: Date | null;
};

const RETURNED = ['id', 'user_id', 'organisation_id', 'location_id', 'status', 'invited_at', 'accepted_at'] as const;

/**
 * The one place that creates memberships (block B06): invitations from the
 * team routes, the owner invitation of the onboarding service, and active
 * memberships for the demo seed and tests (register DR-41). Every method runs
 * in the caller's transaction, which carries the organisation's tenant context.
 */
@Injectable()
export class MembershipWriter {
  constructor(
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(EmailOutbox) private readonly outbox: EmailOutbox,
  ) {}

  /** A standard role or one of this organisation's own; platform roles are never granted here. */
  async findRole(trx: Transaction<DB>, organisationId: string, key: string): Promise<GrantableRole | null> {
    const role = await trx
      .selectFrom('role')
      .select(['id', 'key', 'name', 'scope_type'])
      .where('key', '=', key)
      .where('scope_type', '<>', 'platform')
      .where((eb) => eb.or([eb('organisation_id', 'is', null), eb('organisation_id', '=', organisationId)]))
      // A standard role wins over an organisation's own role with the same key (custom roles: block B22).
      .orderBy(sql`organisation_id IS NULL`, 'desc')
      .executeTakeFirst();
    if (!role) return null;
    const rows = await trx
      .selectFrom('role_permission')
      .select('permission_key')
      .where('role_id', '=', role.id)
      .execute();
    return {
      id: role.id,
      key: role.key,
      name: role.name,
      scopeType: role.scope_type as GrantableRole['scopeType'],
      permissions: rows.flatMap((row) => {
        const key = PermissionKey.safeParse(row.permission_key);
        return key.success ? [key.data] : [];
      }),
    };
  }

  /** Whether the role may be held with or without a location (decisions per role: AUTHORIZATION-MATRIX.md). */
  fits(role: GrantableRole, locationId: string | null): boolean {
    if (role.scopeType === 'location') return locationId !== null;
    if (role.scopeType === 'organisation') return locationId === null;
    return true;
  }

  /**
   * An invitation: the account is created when the address has none (no
   * password; the invitee sets it on acceptance), the membership waits in
   * status `invited`, and the email is queued (DR-40). The answer does not say
   * whether the address already had an account.
   */
  async invite(trx: Transaction<DB>, invitation: Invitation, now: Date): Promise<Membership> {
    const email = invitation.email.trim();
    await trx
      .insertInto('user_')
      .values({ email, name: invitation.name, locale: invitation.locale })
      .onConflict((oc) => oc.column('email').doNothing())
      .execute();
    const user = await trx
      .selectFrom('user_')
      .select(['id', 'locale'])
      .where('email', '=', email)
      .executeTakeFirstOrThrow();

    const row = await this.insert(trx, {
      user_id: user.id,
      organisation_id: invitation.organisationId,
      location_id: invitation.locationId,
      role_id: invitation.role.id,
      status: 'invited',
      invited_by: invitation.invitedBy,
      invited_at: now,
    });
    await this.outbox.enqueue(
      trx,
      { userId: user.id, template: 'invitation', locale: user.locale as Locale, membershipId: row.id },
      now,
    );
    await this.audit.tenant(
      trx,
      {
        organisationId: invitation.organisationId,
        locationId: invitation.locationId,
        action: 'auth.invite_sent',
        actorType: invitation.invitedBy ? 'staff' : 'system',
        actorId: invitation.invitedBy,
        entityType: 'membership',
        entityId: row.id,
        after: { userId: user.id, role: invitation.role.key, locationId: invitation.locationId },
      },
      now,
    );
    return toMembership(row, invitation.role);
  }

  /** An active membership without an invitation: the demo seed, tests (register DR-41) and a verified registrant, who becomes their new organisation's owner (block B28a). */
  async addActive(
    trx: Transaction<DB>,
    member: { userId: string; organisationId: string; locationId: string | null; role: GrantableRole },
    now: Date,
  ): Promise<Membership> {
    const row = await this.insert(trx, {
      user_id: member.userId,
      organisation_id: member.organisationId,
      location_id: member.locationId,
      role_id: member.role.id,
      status: 'active',
      accepted_at: now,
    });
    return toMembership(row, member.role);
  }

  private async insert(
    trx: Transaction<DB>,
    values: {
      user_id: string;
      organisation_id: string;
      location_id: string | null;
      role_id: string;
      status: 'invited' | 'active';
      invited_by?: string | null;
      invited_at?: Date;
      accepted_at?: Date;
    },
  ): Promise<MembershipRow> {
    try {
      return await trx.insertInto('membership').values(values).returning(RETURNED).executeTakeFirstOrThrow();
    } catch (error) {
      mapDatabaseError(error);
    }
  }
}

export function toMembership(row: MembershipRow, role: { key: string; name: string }): Membership {
  return {
    id: row.id,
    userId: row.user_id,
    organisationId: row.organisation_id,
    locationId: row.location_id,
    role: { key: role.key, name: role.name },
    status: row.status as Membership['status'],
    invitedAt: row.invited_at?.toISOString() ?? null,
    acceptedAt: row.accepted_at?.toISOString() ?? null,
  };
}
