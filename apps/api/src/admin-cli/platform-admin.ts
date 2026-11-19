import type { Kysely } from 'kysely';
import type { DB } from '../database/db.generated';
import { AuditWriter } from '../modules/audit/audit-writer';

/**
 * Granting and revoking Guestit Admin rights (block B26; register DR-110).
 * The application role cannot write platform memberships (block B27), so an
 * operator runs this with the migration connection (`npm run admin:grant` /
 * `admin:revoke`; runbook `docs/operations/runbooks/onboarding-guestit-admin.md`).
 * Each change is one transaction: the membership and its platform audit record
 * (actor `system`, the operator and reason in the record). Running it twice
 * changes nothing the second time.
 */
export interface PlatformAdminCommand {
  email: string;
  /** Who runs the command, as recorded in the audit trail. */
  operator: string;
  reason: string;
  now: Date;
}

export type GrantOutcome = { result: 'granted' | 'already_admin'; userId: string; membershipId: string };
export type RevokeOutcome = { result: 'revoked' | 'not_admin'; userId: string };

export class PlatformAdminError extends Error {
  constructor(
    readonly code: 'USER_NOT_FOUND' | 'USER_DISABLED' | 'REASON_REQUIRED' | 'OPERATOR_REQUIRED' | 'LAST_ADMIN',
    message: string,
  ) {
    super(message);
    this.name = 'PlatformAdminError';
  }
}

const ROLE = 'platform_admin';

function validate(command: PlatformAdminCommand): void {
  if (command.operator.trim().length < 2) {
    throw new PlatformAdminError('OPERATOR_REQUIRED', '--operator names who runs this (recorded in the audit trail).');
  }
  if (command.reason.trim().length < 10) {
    throw new PlatformAdminError('REASON_REQUIRED', '--reason is required (at least 10 characters).');
  }
}

async function activeUser(db: Kysely<DB>, email: string): Promise<string> {
  const user = await db
    .selectFrom('user_')
    .select(['id', 'status'])
    .where('email', '=', email.trim())
    .executeTakeFirst();
  if (!user) {
    throw new PlatformAdminError(
      'USER_NOT_FOUND',
      'No Guestit account with that email address. The person first needs an account (an invitation or a sign-up).',
    );
  }
  if (user.status !== 'active') throw new PlatformAdminError('USER_DISABLED', 'That account is disabled.');
  return user.id;
}

function activeAdmins(db: Kysely<DB>, now: Date) {
  return db
    .selectFrom('platform_membership as m')
    .innerJoin('role as r', 'r.id', 'm.role_id')
    .select(['m.id', 'm.user_id'])
    .where('r.key', '=', ROLE)
    .where('r.organisation_id', 'is', null)
    .where('m.revoked_at', 'is', null)
    .where((eb) => eb.or([eb('m.expires_at', 'is', null), eb('m.expires_at', '>', now)]));
}

export async function grantPlatformAdmin(db: Kysely<DB>, command: PlatformAdminCommand): Promise<GrantOutcome> {
  validate(command);
  const userId = await activeUser(db, command.email);
  return db.transaction().execute(async (trx) => {
    const existing = await activeAdmins(trx, command.now).where('m.user_id', '=', userId).executeTakeFirst();
    if (existing) return { result: 'already_admin', userId, membershipId: existing.id };
    const role = await trx
      .selectFrom('role')
      .select('id')
      .where('key', '=', ROLE)
      .where('organisation_id', 'is', null)
      .executeTakeFirstOrThrow();
    const membership = await trx
      .insertInto('platform_membership')
      .values({ user_id: userId, role_id: role.id, reason: command.reason.trim(), granted_at: command.now })
      .returning('id')
      .executeTakeFirstOrThrow();
    await new AuditWriter().platform(
      trx,
      {
        action: 'platform.admin_granted',
        actorType: 'system',
        entityType: 'platform_membership',
        entityId: membership.id,
        after: { userId, role: ROLE, operator: command.operator.trim() },
        reason: command.reason.trim(),
      },
      command.now,
    );
    return { result: 'granted', userId, membershipId: membership.id };
  });
}

export async function revokePlatformAdmin(db: Kysely<DB>, command: PlatformAdminCommand): Promise<RevokeOutcome> {
  validate(command);
  const userId = await activeUser(db, command.email).catch((error: unknown) => {
    // A disabled account can still lose its rights.
    if (error instanceof PlatformAdminError && error.code === 'USER_DISABLED') return null;
    throw error;
  });
  const id =
    userId ??
    (await db.selectFrom('user_').select('id').where('email', '=', command.email.trim()).executeTakeFirstOrThrow()).id;
  return db.transaction().execute(async (trx) => {
    const admins = await activeAdmins(trx, command.now).forUpdate().execute();
    const mine = admins.filter((admin) => admin.user_id === id);
    if (mine.length === 0) return { result: 'not_admin', userId: id };
    if (admins.length === mine.length) {
      throw new PlatformAdminError('LAST_ADMIN', 'This is the last Guestit Admin; grant another one first.');
    }
    for (const membership of mine) {
      await trx
        .updateTable('platform_membership')
        .set({ revoked_at: command.now })
        .where('id', '=', membership.id)
        .execute();
      await new AuditWriter().platform(
        trx,
        {
          action: 'platform.admin_revoked',
          actorType: 'system',
          entityType: 'platform_membership',
          entityId: membership.id,
          after: { userId: id, role: ROLE, operator: command.operator.trim() },
          reason: command.reason.trim(),
        },
        command.now,
      );
    }
    return { result: 'revoked', userId: id };
  });
}
