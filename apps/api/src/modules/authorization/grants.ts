import { Inject, Injectable } from '@nestjs/common';
import { PermissionKey } from '@guestit/contracts';
import { sql } from 'kysely';
import { Clock } from '../../common/clock';
import type { Database } from '../../database/database';
import { DATABASE } from '../../database/database.module';
import { requireDatabase } from '../identity/database-access';
import type { AccessDecision, Permission, ReachDecision, ScopeTarget } from '../tenancy/access';

export type RoleScopeType = 'location' | 'organisation' | 'location_or_organisation' | 'platform';

/** One active membership of a user and the permissions of its role (block B06). */
export interface Grant {
  membershipId: string;
  /** null: a platform membership (Guestit; every organisation). */
  organisationId: string | null;
  /** null with an organisation: the whole organisation. */
  locationId: string | null;
  role: { key: string; name: string };
  scopeType: RoleScopeType;
  permissions: ReadonlySet<Permission>;
}

/**
 * A user's effective grants, read on every check (app_user_grants): there is
 * no cache, so a revoked membership or a changed role takes effect on the
 * next request (docs/security/AUTHORIZATION-MATRIX.md § Enforcement in code).
 */
@Injectable()
export class GrantReader {
  constructor(
    @Inject(DATABASE) private readonly database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  async grants(userId: string): Promise<Grant[]> {
    const { rows } = await sql<{
      membership_id: string;
      organisation_id: string | null;
      location_id: string | null;
      role_key: string;
      role_name: string;
      scope_type: RoleScopeType;
      permission_key: string | null;
    }>`SELECT membership_id, organisation_id, location_id, role_key, role_name, scope_type, permission_key
       FROM app_user_grants(${userId}, ${this.clock.now()})`.execute(requireDatabase(this.database));
    const byMembership = new Map<string, Grant & { permissions: Set<Permission> }>();
    for (const row of rows) {
      let grant = byMembership.get(row.membership_id);
      if (!grant) {
        grant = {
          membershipId: row.membership_id,
          organisationId: row.organisation_id,
          locationId: row.location_id,
          role: { key: row.role_key, name: row.role_name },
          scopeType: row.scope_type,
          permissions: new Set(),
        };
        byMembership.set(row.membership_id, grant);
      }
      // A key the code does not know yet grants nothing.
      const key = PermissionKey.safeParse(row.permission_key);
      if (key.success) grant.permissions.add(key.data);
    }
    return [...byMembership.values()];
  }
}

const isPlatform = (grant: Grant) => grant.organisationId === null;

/**
 * The grants that apply to a target: platform grants, organisation-wide
 * grants of its organisation and, for a location, grants at that location.
 */
export function covering(grants: readonly Grant[], target: ScopeTarget): Grant[] {
  return grants.filter(
    (grant) =>
      isPlatform(grant) ||
      (grant.organisationId === target.organisationId &&
        (grant.locationId === null || (target.locationId !== undefined && grant.locationId === target.locationId))),
  );
}

/**
 * Writes to a location's reservations (block B22c; decision B8; register
 * DR-75 a and interpretation 1): an organisation-wide membership makes them
 * only with `reservation.group_manage` as well; without it HQ only reads.
 */
export const RESERVATION_WRITES: ReadonlySet<Permission> = new Set<Permission>([
  'reservation.create',
  'reservation.modify',
  'reservation.cancel',
  'reservation.overbook',
  'reservation.service',
  'table.assign',
  'table.lock',
]);

/**
 * - nothing in the organisation (and no platform grant) → out_of_scope (404);
 * - a location outside the user's locations → out_of_scope (it is not theirs to see);
 * - an organisation-level target reached only through location grants → forbidden;
 * - a reservation write at a location reached only through organisation-wide
 *   grants without `reservation.group_manage` → forbidden (DR-75 a);
 * - otherwise granted when a covering grant holds the permission, else forbidden.
 */
export function decideFrom(grants: readonly Grant[], permission: Permission, target: ScopeTarget): AccessDecision {
  const relevant = grants.filter((grant) => isPlatform(grant) || grant.organisationId === target.organisationId);
  if (relevant.length === 0) return 'out_of_scope';
  const applicable = covering(relevant, target);
  if (applicable.length === 0) return target.locationId !== undefined ? 'out_of_scope' : 'forbidden';
  const holding = applicable.filter((grant) => grant.permissions.has(permission));
  if (holding.length === 0) return 'forbidden';
  if (target.locationId === undefined || !RESERVATION_WRITES.has(permission)) return 'granted';
  // At the location itself, or as Guestit: the permission alone decides.
  if (holding.some((grant) => isPlatform(grant) || grant.locationId === target.locationId)) return 'granted';
  // Only through HQ: the organisation-wide grants must also carry group_manage.
  return applicable.some((grant) => grant.locationId === null && grant.permissions.has('reservation.group_manage'))
    ? 'granted'
    : 'forbidden';
}

/** Which locations of an organisation the user reaches with a permission (perLocation routes). */
export function reachFrom(grants: readonly Grant[], permission: Permission, organisationId: string): ReachDecision {
  const relevant = grants.filter((grant) => isPlatform(grant) || grant.organisationId === organisationId);
  if (relevant.length === 0) return { decision: 'out_of_scope' };
  const holding = relevant.filter((grant) => grant.permissions.has(permission));
  if (holding.some((grant) => grant.locationId === null)) return { decision: 'granted', reach: 'all' };
  const locations = [...new Set(holding.map((grant) => grant.locationId as string))];
  return locations.length > 0 ? { decision: 'granted', reach: locations } : { decision: 'forbidden' };
}

/**
 * A platform route (block B27a): only grants without an organisation count —
 * a platform membership; a support grant for one organisation does not.
 */
export function decidePlatformFrom(grants: readonly Grant[], permission: Permission): AccessDecision {
  const platform = grants.filter(isPlatform);
  if (platform.length === 0) return 'out_of_scope';
  return platform.some((grant) => grant.permissions.has(permission)) ? 'granted' : 'forbidden';
}

/** Every permission the user holds at a target (the role ceiling, register DR-46). */
export function permissionsAt(grants: readonly Grant[], target: ScopeTarget): Set<Permission> {
  return new Set(covering(grants, target).flatMap((grant) => [...grant.permissions]));
}
