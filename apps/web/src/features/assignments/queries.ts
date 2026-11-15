import type { FeasibleSeat, Reservation } from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api/endpoints';
import { useScope } from '../reservations/queries';

/**
 * Data of the assignment screens (block B18). Every key starts with
 * ['reservations', locationId] so a reservation change refreshes them too.
 */
export function useWorkList(range: { from: string; to: string } | { businessDate: string; serviceId: string }) {
  const scope = useScope();
  return useQuery({
    queryKey: ['reservations', scope.locationId, 'unassigned', range],
    queryFn: () => api.unassigned(scope, range),
  });
}

/** The valid seats of one reservation as the server's engine sees them; refetched for every new version. */
export function useFeasible(reservation: Pick<Reservation, 'id' | 'version'> | null, enabled = true) {
  const scope = useScope();
  return useQuery({
    queryKey: ['reservations', scope.locationId, 'feasible', reservation?.id ?? 'none', reservation?.version ?? 0],
    queryFn: () => api.feasible(scope, reservation!.id),
    enabled: enabled && reservation !== null,
    staleTime: 15_000,
  });
}

/**
 * The one-click suggestion (prototype twVoorstel): the best seat in the
 * reservation's own zone, otherwise the best anywhere. Never a seat that is
 * not proposed automatically; the server's ranking decides "best".
 */
export function suggestion(items: readonly FeasibleSeat[], zoneId: string): FeasibleSeat | null {
  const proposable = items.filter((item) => !item.excluded);
  return proposable.find((item) => item.zoneId === zoneId) ?? proposable[0] ?? null;
}
