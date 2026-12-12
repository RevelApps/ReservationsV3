import { z } from 'zod';

/**
 * Permission keys and the memberships shown in GET /me (block B06;
 * docs/security/AUTHORIZATION-MATRIX.md). Kept apart from the request bodies
 * so the auth contracts can use them without a circular import.
 */

/** Every capability in the matrix, in the matrix's order. A test compares this list with the document. */
export const PERMISSION_KEYS = [
  'reservation.read',
  'location.read',
  'reservation.create',
  'reservation.modify',
  'reservation.cancel',
  'reservation.overbook',
  'table.assign',
  'capacity.modify',
  'settings.modify',
  'guest.read',
  'guest.modify',
  'guest.export',
  'guest.merge',
  'table.lock',
  'optimizer.configure',
  'prediction.read',
  'import.execute',
  'user.manage',
  'location.manage',
  'report.read',
  'audit.read',
  'reservation.service',
  'reservation.group_manage',
  'device.trust',
  'integration.manage',
  'organisation.create',
  'external_link.verify',
  'trial.convert',
  'organisation.read',
  'support.access',
  'support.manage',
  'import.dietary',
  'audit.activity_read',
  // FEAT-025 (register DR-164): gift cards and packages.
  'giftcard.read',
  'giftcard.sell',
  'giftcard.redeem',
  'giftcard.adjust',
  'giftcard.manage',
  // FEAT-026 (registers DR-165, DR-175): marketing campaigns.
  'marketing.read',
  'marketing.edit',
  'marketing.send',
  'marketing.settings',
] as const;
export const PermissionKey = z.enum(PERMISSION_KEYS);
export type PermissionKey = z.infer<typeof PermissionKey>;

/** The standard roles; an organisation's own roles use the same key format (block B22). */
export const STANDARD_ROLE_KEYS = [
  'floor_staff',
  'host',
  'reservation_manager',
  'location_manager',
  'organisation_admin',
  'read_only',
  'support',
  'platform_admin',
] as const;
export const RoleKey = z.string().regex(/^[a-z][a-z0-9_]{1,49}$/, 'role: lower-case key');

/** One of the signed-in user's memberships with its effective permissions (GET /me). */
export const MeMembership = z.object({
  membershipId: z.uuid(),
  /** location: one location; organisation: every location; platform: every organisation (Guestit). */
  scope: z.enum(['location', 'organisation', 'platform']),
  organisationId: z.uuid().nullable(),
  locationId: z.uuid().nullable(),
  role: z.object({ key: RoleKey, name: z.string() }),
  permissions: z.array(PermissionKey),
});
export type MeMembership = z.infer<typeof MeMembership>;
