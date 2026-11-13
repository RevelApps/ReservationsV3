import type { Location, Me, MeMembership } from '@guestit/contracts';
import { useQueries, useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api } from '../api/endpoints';
import { trustedDevice } from './browser-memory';

export const ME_KEY = ['me'] as const;

/** The signed-in user, session and memberships (GET /me). A 401 means: nobody signed in. */
export function useMe() {
  const query = useQuery({ queryKey: ME_KEY, queryFn: api.me, retry: false, staleTime: 30_000 });
  const deviceId = query.data?.session.trustedDeviceId;
  useEffect(() => {
    // A session opened on a trusted device names it: remember it for the PIN screen.
    if (deviceId) trustedDevice.set(deviceId);
  }, [deviceId]);
  return query;
}

/** Organisations where the user holds a membership (location or organisation scope). */
export function organisationsOf(me: Me): string[] {
  const ids = me.memberships
    .filter((m: MeMembership) => m.scope !== 'platform' && m.organisationId)
    .map((m) => m.organisationId as string);
  return [...new Set(ids)];
}

/**
 * The locations the user may open (acceptance 4): the API lists, per
 * organisation, only the locations the caller reaches with location.read.
 */
export function useMyLocations(me: Me | undefined) {
  const organisations = me ? organisationsOf(me) : [];
  const queries = useQueries({
    queries: organisations.map((organisationId) => ({
      queryKey: ['locations', organisationId],
      queryFn: () => api.locations(organisationId),
      staleTime: 60_000,
    })),
  });
  const pending = queries.some((q) => q.isPending);
  const error = queries.find((q) => q.error)?.error ?? null;
  const locations: Location[] = queries
    .flatMap((q) => q.data?.items ?? [])
    .sort((a, b) => a.name.localeCompare(b.name));
  return { locations, pending: me === undefined || pending, error, refetch: () => queries.forEach((q) => q.refetch()) };
}

/** Whether the user holds a permission at a location (through a location or organisation membership). */
export function holdsAt(me: Me, permission: string, location: Pick<Location, 'id' | 'organisationId'>): boolean {
  return me.memberships.some(
    (m) =>
      m.permissions.includes(permission as never) &&
      m.organisationId === location.organisationId &&
      (m.scope === 'organisation' || m.locationId === location.id),
  );
}
