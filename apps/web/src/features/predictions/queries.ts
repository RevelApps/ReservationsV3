import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api/endpoints';
import { useCan } from '../../lib/session/permissions';
import { useScope } from '../reservations/queries';

/**
 * The advisory predictions of one business date (block B21b; PRED-001..005;
 * register DR-89). Under ['reservations', locationId] so a booking change
 * refreshes them; only fetched with prediction.read. They never decide
 * anything: availability and stay lengths stay the server's own rules.
 */
export function usePredictions(date: string, enabled = true) {
  const scope = useScope();
  const can = useCan();
  const allowed = can('prediction.read');
  const query = useQuery({
    queryKey: ['reservations', scope.locationId, 'predictions', date],
    queryFn: () => api.predictions(scope, date),
    enabled: enabled && allowed,
    staleTime: 60_000,
  });
  return { ...query, allowed };
}
