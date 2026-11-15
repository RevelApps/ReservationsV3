import type { Location, Me, PermissionKey } from '@guestit/contracts';
import { useMemo } from 'react';
import { useCurrent } from '../../app/LocationContext';

/**
 * The signed-in user's permissions at one location (block B17), from the
 * memberships of GET /me: a location membership there, an organisation
 * membership of its organisation, or a platform membership. Screens use this
 * only to hide controls; the server decides every request (CLAUDE.md § 7).
 */
export function permissionsAt(me: Me, location: Pick<Location, 'id' | 'organisationId'>): Set<PermissionKey> {
  const granted = new Set<PermissionKey>();
  for (const membership of me.memberships) {
    const applies =
      membership.scope === 'platform' ||
      (membership.scope === 'organisation' && membership.organisationId === location.organisationId) ||
      (membership.scope === 'location' && membership.locationId === location.id);
    if (applies) for (const key of membership.permissions) granted.add(key);
  }
  return granted;
}

export type Can = (key: PermissionKey) => boolean;

/** `can('reservation.create')` for the current location. */
export function useCan(): Can {
  const { me, location } = useCurrent();
  return useMemo(() => {
    const granted = permissionsAt(me, location);
    return (key: PermissionKey) => granted.has(key);
  }, [me, location]);
}
