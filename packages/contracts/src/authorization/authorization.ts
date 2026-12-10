import { z } from 'zod';
import { Locale } from '../common/locale.ts';
import { Email, LinkToken } from '../auth/auth.ts';
import { RoleKey } from './permissions.ts';

/**
 * Authorization (block B06; docs/security/AUTHORIZATION-MATRIX.md). The
 * server decides every permission; these keys let a client show or hide
 * actions, never grant them.
 */

const Instant = z.iso.datetime({ offset: true });

const PersonName = z
  .string()
  .min(1)
  .max(200)
  .refine((value) => value === value.trim(), 'no leading or trailing spaces');

/**
 * POST /orgs/:orgId/users/invite. Without locationId the membership covers the
 * whole organisation. The inviter can grant only a role whose permissions they
 * hold themselves, within their own scope (register DR-46).
 */
export const InviteRequest = z.strictObject({
  email: Email,
  name: PersonName,
  roleKey: RoleKey,
  locationId: z.uuid().optional(),
  locale: Locale.optional(),
});
export type InviteRequest = z.infer<typeof InviteRequest>;

/** FEAT-024 P11 (DR-161 ah): suspended = access switched off at the location, history kept. */
export const MembershipStatus = z.enum(['invited', 'active', 'suspended', 'revoked']);

export const Membership = z.object({
  id: z.uuid(),
  userId: z.uuid(),
  organisationId: z.uuid(),
  locationId: z.uuid().nullable(),
  role: z.object({ key: RoleKey, name: z.string() }),
  status: MembershipStatus,
  invitedAt: Instant.nullable(),
  acceptedAt: Instant.nullable(),
});
export type Membership = z.infer<typeof Membership>;

/**
 * POST /auth/invitations/accept. A new account sets its password here (and
 * may set its name); an existing account confirms its current password.
 */
export const AcceptInvitationRequest = z.strictObject({
  token: LinkToken,
  password: z.string().min(1).max(1024),
  name: PersonName.optional(),
});
export type AcceptInvitationRequest = z.infer<typeof AcceptInvitationRequest>;

export const AuthorizationErrorCode = z.enum([
  'MEMBERSHIP_EXISTS',
  'LAST_ADMINISTRATOR',
  'ROLE_NOT_GRANTABLE',
  'UNKNOWN_ROLE',
  // FEAT-015: a permission the caller does not hold, or one's own permissions.
  'PERMISSION_NOT_GRANTABLE',
  'OWN_PERMISSIONS',
]);
export type AuthorizationErrorCode = z.infer<typeof AuthorizationErrorCode>;
