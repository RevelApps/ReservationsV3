import { SetMetadata } from '@nestjs/common';
import type { Request } from 'express';

/**
 * Access declarations and the seams behind them (block B04; register DR-35).
 *
 * Every route declares either @Public() or @RequirePermission(...); the
 * AccessGuard refuses a route that declares neither, and the route-scan test
 * proves none exists. Identity (block B05) and permissions (block B06) sit
 * behind two ports whose production implementations fail closed until those
 * blocks replace them: no request is authenticated, so every protected route
 * answers 401 in staging and production. Tests bind their own implementations.
 */

/** Permissions used so far; block B06 owns the full matrix (docs/security/AUTHORIZATION-MATRIX.md). */
export const PERMISSIONS = ['location.read', 'location.manage'] as const;
export type Permission = (typeof PERMISSIONS)[number];

export type AccessRule = { kind: 'public' } | { kind: 'permission'; permission: Permission };

export const ACCESS_RULE = 'guestit:access-rule';

/** No authentication and no tenant scope (health checks; later the public booking pages). */
export const Public = () => SetMetadata(ACCESS_RULE, { kind: 'public' } satisfies AccessRule);

/** An authenticated user whose scope covers :orgId (and :locationId) and who holds the permission. */
export const RequirePermission = (permission: Permission) =>
  SetMetadata(ACCESS_RULE, { kind: 'permission', permission } satisfies AccessRule);

export interface Identity {
  userId: string;
}

/** Resolves the signed-in user of a request (block B05: the session cookie). */
export abstract class IdentityResolver {
  abstract resolve(request: Request): Promise<Identity | null>;
}

/** Until block B05 there are no sessions: nobody is signed in. */
export class NoSessionIdentityResolver extends IdentityResolver {
  resolve(): Promise<Identity | null> {
    return Promise.resolve(null);
  }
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
