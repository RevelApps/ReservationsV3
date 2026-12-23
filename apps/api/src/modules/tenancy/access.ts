import { SetMetadata } from '@nestjs/common';
import { PERMISSION_KEYS, type PermissionKey } from '@guestit/contracts';
import type { Request } from 'express';

/**
 * Access declarations and the seams behind them (blocks B04, B05; registers
 * DR-35, DR-39).
 *
 * Every route declares exactly one rule — @Public(), @RequireSession(),
 * @RequirePermission(...) or @RequireTrustedDevice() — and the AccessGuard
 * refuses a route that declares none; the route-scan test proves none exists.
 * Identity is the session cookie (block B05, SessionIdentityResolver);
 * permissions come from memberships and roles (block B06,
 * DatabasePermissionChecker in AuthorizationModule). Tests may bind their own.
 */

/** Every permission of the matrix (docs/security/AUTHORIZATION-MATRIX.md; block B06). */
export const PERMISSIONS = PERMISSION_KEYS;
export type Permission = PermissionKey;

export interface SessionRuleOptions {
  /** A sensitive action: the password was confirmed in the last 10 minutes (decision B2). */
  stepUp?: boolean;
  /** Not allowed from a PIN-based session (for example setting the PIN). */
  passwordOnly?: boolean;
}

export interface PermissionRuleOptions {
  /** A sensitive action: step-up within 10 minutes (decision B2). */
  stepUp?: boolean;
  /**
   * An organisation-level route that also serves location-scoped grants: the
   * guard admits a user who holds the permission at some location of the
   * organisation, and the request context lists the locations they reach
   * (block B06; for example the location list, or inviting at one's own location).
   */
  perLocation?: boolean;
  /**
   * The route names a record by id instead of :orgId — its scope is looked up
   * first (ScopeResolver) and authorized like a path scope; unknown = 404.
   */
  scopeFrom?: ScopeSource;
  /**
   * A Guestit route without a tenant in the path (block B27a: the admin
   * console): only a platform grant counts — none at all is 404, one without
   * the permission 403.
   */
  platform?: boolean;
  /**
   * A mutation that stays open when the organisation's trial is read-only
   * (block B28b; DR-83 a): only exports, which copy data out and change nothing
   * but the audit log.
   */
  allowReadOnly?: boolean;
  /**
   * An advanced reservation action (DR-202): besides its own permission the
   * user must manage the location (`settings.modify`), as on the screen, where
   * "Advanced" is only shown to who does.
   */
  advanced?: boolean;
}

/** Records whose scope the guard can look up by id (authorization before lookup). */
export type ScopeSource = 'membership';

export type AccessRule =
  | { kind: 'public' }
  | ({ kind: 'session' } & SessionRuleOptions)
  | ({ kind: 'permission'; permission: Permission } & PermissionRuleOptions)
  | { kind: 'trusted_device' };

export const ACCESS_RULE = 'guestit:access-rule';

/** No authentication and no tenant scope (health checks; later the public booking pages). */
export const Public = () => SetMetadata(ACCESS_RULE, { kind: 'public' } satisfies AccessRule);

/** A signed-in user, no tenant scope (own profile, own sessions, step-up, PIN). */
export const RequireSession = (options: SessionRuleOptions = {}) =>
  SetMetadata(ACCESS_RULE, { kind: 'session', ...options } satisfies AccessRule);

/** An authenticated user whose scope covers :orgId (and :locationId) and who holds the permission. */
export const RequirePermission = (permission: Permission, options: PermissionRuleOptions = {}) =>
  SetMetadata(ACCESS_RULE, { kind: 'permission', permission, ...options } satisfies AccessRule);

/** A request from a device trusted for PIN switching (its device cookie), no user yet. */
export const RequireTrustedDevice = () => SetMetadata(ACCESS_RULE, { kind: 'trusted_device' } satisfies AccessRule);

/** The server-side session behind a request (block B05). */
export interface SessionPrincipal {
  id: string;
  userId: string;
  authMethod: 'password' | 'pin' | 'email';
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

/**
 * Which locations of an organisation a user reaches with a permission:
 * `all` (an organisation-wide or platform grant) or a list (location grants).
 */
export type Reach = 'all' | readonly string[];

export type ReachDecision = { decision: 'granted'; reach: Reach } | { decision: 'forbidden' | 'out_of_scope' };

/** Decides a permission for a user and a scope (block B06: memberships and roles). */
export abstract class PermissionChecker {
  /**
   * With a location: a grant covering that location. Without one: an
   * organisation-wide (or platform) grant.
   */
  abstract decide(userId: string, permission: Permission, target: ScopeTarget): Promise<AccessDecision>;

  /** For perLocation routes. The default treats only an organisation-wide grant as reach. */
  async reach(userId: string, permission: Permission, organisationId: string): Promise<ReachDecision> {
    const decision = await this.decide(userId, permission, { organisationId });
    return decision === 'granted' ? { decision, reach: 'all' } : { decision };
  }

  /** For platform routes (block B27a). The default refuses: only the database checker knows platform grants. */
  decidePlatform(_userId: string, _permission: Permission): Promise<AccessDecision> {
    return Promise.resolve('out_of_scope');
  }
}

/** Looks up the scope of a record named by id (scopeFrom routes); null = unknown. */
export abstract class ScopeResolver {
  abstract resolve(source: ScopeSource, id: string): Promise<ScopeTarget | null>;
}

/**
 * Whether an organisation is read-only because its trial ended (block B28b;
 * decision B5; register DR-83 a): staff may read but not change. Asked by the
 * access guard before every tenant mutation, once the permission is granted.
 */
export abstract class TrialStatus {
  abstract readOnly(organisationId: string): Promise<boolean>;
}

/** No organisation is read-only (unit tests of the guard that do not concern trials). */
export class NoTrialStatus extends TrialStatus {
  readOnly(): Promise<boolean> {
    return Promise.resolve(false);
  }
}

/** Nothing is in anyone's scope (the seam's fail-closed default; tests). */
export class DenyAllPermissionChecker extends PermissionChecker {
  decide(): Promise<AccessDecision> {
    return Promise.resolve('out_of_scope');
  }
}
