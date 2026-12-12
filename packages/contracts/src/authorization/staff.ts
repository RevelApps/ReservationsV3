import { z } from 'zod';
import { type PermissionKey as Key, PermissionKey, RoleKey } from './permissions.ts';

/**
 * FEAT-015: the staff of a location and their permissions (handover-003;
 * register DR-133, DR-152). The role is the default; per person a permission
 * may be granted although the role lacks it, or removed although the role has
 * it. The server decides: these shapes let the Settings → Staff screen show
 * the effective value and what may be changed, never grant anything.
 */

/**
 * The permissions an override may change, grouped as the staff screen shows
 * them. Left out on purpose: `location.read` (the base of every membership),
 * the owner's organisation-wide permissions and the Guestit permissions —
 * the database refuses them too.
 */
export const PERMISSION_GROUPS = [
  {
    group: 'service',
    keys: [
      'reservation.read',
      'reservation.create',
      'reservation.modify',
      'reservation.cancel',
      'reservation.service',
      'table.assign',
      'table.lock',
      'reservation.overbook',
    ],
  },
  { group: 'guests', keys: ['guest.read', 'guest.modify', 'guest.export', 'guest.merge'] },
  {
    group: 'setup',
    keys: [
      'settings.modify',
      'capacity.modify',
      'optimizer.configure',
      'integration.manage',
      'device.trust',
      'import.execute',
    ],
  },
  {
    group: 'management',
    keys: ['report.read', 'prediction.read', 'audit.activity_read', 'audit.read', 'user.manage'],
  },
  // FEAT-025 (register DR-164): a manager can let a waiter sell or redeem gift cards.
  {
    group: 'giftcards',
    keys: ['giftcard.read', 'giftcard.sell', 'giftcard.redeem', 'giftcard.adjust', 'giftcard.manage'],
  },
  // FEAT-026 (DR-175): a manager can let a colleague draft or send campaigns; the sender settings stay with the owner.
  { group: 'marketing', keys: ['marketing.read', 'marketing.edit', 'marketing.send'] },
] as const satisfies readonly { group: string; keys: readonly Key[] }[];

export const OVERRIDABLE_PERMISSIONS: readonly Key[] = PERMISSION_GROUPS.flatMap((g) => g.keys);

/** Never granted to Floor Staff by an override, until register DR-133 decides otherwise (decision B3). */
export const FLOOR_STAFF_NEVER: readonly Key[] = ['reservation.modify', 'reservation.cancel'];

export const StaffOverride = z.object({
  permission: PermissionKey,
  granted: z.boolean(),
  /** The role now gives the same value (after a role change): the override changes nothing. */
  redundant: z.boolean(),
});
export type StaffOverride = z.infer<typeof StaffOverride>;

export const StaffMember = z.object({
  membershipId: z.uuid(),
  userId: z.uuid(),
  name: z.string(),
  email: z.string(),
  /** FEAT-024 P11 (DR-161 ah): suspended = access switched off; the PIN and sign-in stop working here. */
  status: z.enum(['invited', 'active', 'suspended']),
  /** The person has set a PIN (or was given one); the PIN itself is never shown. */
  hasPin: z.boolean(),
  /** location: managed here; organisation: head office, shown read only. */
  scope: z.enum(['location', 'organisation']),
  role: z.object({ key: RoleKey, name: z.string() }),
  /** What the role gives. */
  roleDefaults: z.array(PermissionKey),
  /** What the person holds: the role ± the overrides. */
  permissions: z.array(PermissionKey),
  overrides: z.array(StaffOverride),
  /** Overrides that change something ("2 different from the role"). */
  different: z.int().min(0),
  /** The caller may change this person's role and permissions (not their own, not above their own). */
  editable: z.boolean(),
  version: z.int().min(1),
});
export type StaffMember = z.infer<typeof StaffMember>;

export const StaffRole = z.object({ key: RoleKey, name: z.string(), permissions: z.array(PermissionKey) });
export type StaffRole = z.infer<typeof StaffRole>;

/** GET /orgs/:o/locations/:l/staff */
export const StaffList = z.object({
  items: z.array(StaffMember),
  /** The roles the caller may give at this location (only roles whose permissions they hold). */
  roles: z.array(StaffRole),
  /** The permissions the caller may change by an override (those they hold themselves). */
  grantable: z.array(PermissionKey),
});
export type StaffList = z.infer<typeof StaffList>;

/** PUT …/staff/:membershipId/active (FEAT-024 P11; DR-161 ah): switch access at the location off or on. */
export const StaffActiveRequest = z.strictObject({ active: z.boolean(), version: z.int().min(1) });
export type StaffActiveRequest = z.infer<typeof StaffActiveRequest>;

/** POST …/staff/:membershipId/pin (FEAT-024 P11; DR-161 c): a new six-digit PIN, shown once. */
export const StaffPinRequest = z.strictObject({ version: z.int().min(1) });
export type StaffPinRequest = z.infer<typeof StaffPinRequest>;
export const StaffPinResult = z.object({
  /** Shown once to the manager, who passes it on; only its Argon2id hash is stored. */
  pin: z.string().regex(/^\d{6}$/),
  member: StaffMember,
});
export type StaffPinResult = z.infer<typeof StaffPinResult>;

/** PUT …/staff/:membershipId/permissions — the whole set; an empty list is "back to the default of the role". */
export const StaffPermissionsRequest = z.strictObject({
  version: z.int().min(1),
  overrides: z
    .array(z.strictObject({ permission: PermissionKey, granted: z.boolean() }))
    .max(OVERRIDABLE_PERMISSIONS.length)
    .refine((items) => new Set(items.map((i) => i.permission)).size === items.length, 'each permission once'),
});
export type StaffPermissionsRequest = z.infer<typeof StaffPermissionsRequest>;

/** PUT …/staff/:membershipId/role — the overrides stay (FEAT-015 item 4). */
export const StaffRoleRequest = z.strictObject({ version: z.int().min(1), roleKey: RoleKey });
export type StaffRoleRequest = z.infer<typeof StaffRoleRequest>;
