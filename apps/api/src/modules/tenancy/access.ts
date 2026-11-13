import { SetMetadata } from '@nestjs/common';
import type { Request } from 'express';

/**
 * Access declarations and the seams behind them (blocks B04, B05; registers
 * DR-35, DR-39).
 *
 * Every route declares exactly one rule — @Public(), @RequireSession(),
 * @RequirePermission(...) or @RequireTrustedDevice() — and the AccessGuard
 * refuses a route that declares none; the route-scan test proves none exists.
 * Identity is the session cookie (block B05, SessionIdentityResolver).
 * Permissions (block B06) still sit behind a port whose production
 * implementation fails closed: nothing is in anyone's scope, so every
 * permission route answers 404 until block B06. Tests bind their own.
 */

/** Permissions used so far; block B06 owns the full matrix (docs/security/AUTHORIZATION-MATRIX.md). */
export const PERMISSIONS = ['location.read', 'location.manage', 'device.trust'] as const;
export type Permission = (typeof PERMISSIONS)[number];

export interface SessionRuleOptions {
  /** A sensitive action: the password was confirmed in the last 10 minutes (decision B2). */
  stepUp?: boolean;
  /** Not allowed from a PIN-based session (for example setting the PIN). */
  passwordOnly?: boolean;
}

export type AccessRule =
  | { kind: 'public' }
  | ({ kind: 'session' } & SessionRuleOptions)
  | { kind: 'permission'; permission: Permission; stepUp?: boolean }
  | { kind: 'trusted_device' };

export const ACCESS_RULE = 'guestit:access-rule';

/** No authentication and no tenant scope (health checks; later the public booking pages). */
export const Public = () => SetMetadata(ACCESS_RULE, { kind: 'public' } satisfies AccessRule);

/** A signed-in user, no tenant scope (own profile, own sessions, step-up, PIN). */
export const RequireSession = (options: SessionRuleOptions = {}) =>
  SetMetadata(ACCESS_RULE, { kind: 'session', ...options } satisfies AccessRule);

/** An authenticated user whose scope covers :orgId (and :locationId) and who holds the permission. */
export const RequirePermission = (permission: Permission, options: { stepUp?: boolean } = {}) =>
  SetMetadata(ACCESS_RULE, { kind: 'permission', permission, ...options } satisfies AccessRule);

/** A request from a device trusted for PIN switching (its device cookie), no user yet. */
export const RequireTrustedDevice = () => SetMetadata(ACCESS_RULE, { kind: 'trusted_device' } satisfies AccessRule);

/** The server-side session behind a request (block B05). */
export interface SessionPrincipal {
  id: string;
  userId: string;
  authMethod: 'password' | 'pin';
  activeOrganisationId: string | null;
  activeLocationId: string | null;
  trustedDeviceId: string | null;
  stepUpAt: Date | null;
  csrfTokenHash: Buffer;
  idleExpiresAt: Date;
  absoluteExpiresAt: Date;
}

export interface Identity {
  userId: string;
  /** Present for every production identity. */
  session?: SessionPrincipal;
  /**
   * Only test resolvers set this (test/support): their requests carry no
   * cookie, so there is nothing to forge. The production resolver never does,
   * so a state-changing request without a valid CSRF token is always refused.
   */
  csrfExempt?: true;
}

/** Resolves the signed-in user of a request (block B05: the session cookie). */
export abstract class IdentityResolver {
  abstract resolve(request: Request): Promise<Identity | null>;
}

/** A device trusted for PIN switching, from its cookie (block B05). */
export interface DevicePrincipal {
  deviceId: string;
  organisationId: string;
  locationId: string;
}

export abstract class DeviceResolver {
  abstract resolve(request: Request): Promise<DevicePrincipal | null>;
}

export interface ScopeTarget {
  organisationId: string;
  locationId?: string;
}

/**
 * - `out_of_scope`: the user has no access to this organisation or location → 404
 * - `forbidden`: in scope, but the permission is missing → 403
 * - `granted`
 */
export type AccessDecision = 'granted' | 'forbidden' | 'out_of_scope';

/** Decides a permission for a user and a scope (block B06: memberships and roles). */
export abstract class PermissionChecker {
  abstract decide(userId: string, permission: Permission, target: ScopeTarget): Promise<AccessDecision>;
}

/** Until block B06 there are no memberships: nothing is in anyone's scope. */
export class DenyAllPermissionChecker extends PermissionChecker {
  decide(): Promise<AccessDecision> {
    return Promise.resolve('out_of_scope');
  }
}
