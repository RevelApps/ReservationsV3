import { type Location, type Me, type PermissionKey, READ_ONLY_TRIAL_STATES } from '@guestit/contracts';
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
  const throughHq = new Set<PermissionKey>();
  let groupManage = false;
  for (const membership of me.memberships) {
    const hq = membership.scope === 'organisation' && membership.organisationId === location.organisationId;
    const direct =
      membership.scope === 'platform' || (membership.scope === 'location' && membership.locationId === location.id);
    if (hq) {
      for (const key of membership.permissions) throughHq.add(key);
      if (membership.permissions.includes('reservation.group_manage')) groupManage = true;
    }
    if (direct) for (const key of membership.permissions) granted.add(key);
  }
  // Block B22c (register DR-75 a): a reservation write through HQ also needs reservation.group_manage.
  for (const key of throughHq) if (groupManage || !RESERVATION_WRITES.has(key)) granted.add(key);
  return readOnlyFilter(me, location.organisationId, granted);
}

/** What stays usable while an organisation's trial is read-only (block B28b; DR-83 a): reading and exporting. */
const READ_ONLY_KEEPS: ReadonlySet<PermissionKey> = new Set<PermissionKey>([
  'reservation.read',
  'location.read',
  'guest.read',
  'guest.export',
  'prediction.read',
  'report.read',
  'audit.read',
  'audit.activity_read',
  'organisation.read',
  'giftcard.read',
  'marketing.read',
]);

/** True when the organisation's trial ended its grace period (the server answers changes 403 TRIAL_READ_ONLY). */
export function isReadOnly(me: Me, organisationId: string): boolean {
  const state = me.trials?.find((trial) => trial.organisationId === organisationId)?.state;
  return state !== undefined && (READ_ONLY_TRIAL_STATES as readonly string[]).includes(state);
}

function readOnlyFilter(me: Me, organisationId: string, granted: Set<PermissionKey>): Set<PermissionKey> {
  if (!isReadOnly(me, organisationId)) return granted;
  return new Set([...granted].filter((key) => READ_ONLY_KEEPS.has(key)));
}

/** The writes an organisation-wide membership makes only with reservation.group_manage (as on the server). */
const RESERVATION_WRITES: ReadonlySet<PermissionKey> = new Set<PermissionKey>([
  'reservation.create',
  'reservation.modify',
  'reservation.cancel',
  'reservation.overbook',
  'reservation.service',
  'table.assign',
  'table.lock',
]);

/** An organisation-wide (HQ) or Guestit membership for the organisation: the HQ area (block B22c). */
export function hqPermissions(me: Me, organisationId: string): Set<PermissionKey> {
  const granted = new Set<PermissionKey>();
  for (const membership of me.memberships) {
    if (
      membership.scope === 'platform' ||
      (membership.scope === 'organisation' && membership.organisationId === organisationId)
    ) {
      for (const key of membership.permissions) granted.add(key);
    }
  }
  return readOnlyFilter(me, organisationId, granted);
}

export type Can = (key: PermissionKey) => boolean;

/** `can('reservation.create')` for the current location. */
/** What the user may do in the HQ area of the current location's organisation (block B22c). */
export function useHqCan(): Can {
  const { me, location } = useCurrent();
  return useMemo(() => {
    const granted = hqPermissions(me, location.organisationId);
    return (key: PermissionKey) => granted.has(key);
  }, [me, location]);
}

export function useCan(): Can {
  const { me, location } = useCurrent();
  return useMemo(() => {
    const granted = permissionsAt(me, location);
    return (key: PermissionKey) => granted.has(key);
  }, [me, location]);
}
