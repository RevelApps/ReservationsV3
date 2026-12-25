import { useQuery } from '@tanstack/react-query';
import { api, type Scope } from '../../lib/api/endpoints';
import { useScope } from '../reservations/queries';

/** FEAT-041 (DR-208): the drawn floor plan of this location. It changes only when somebody takes a new one over. */
export const floorPlanKey = (scope: Scope) => ['floor-plan', scope.locationId] as const;

export function useFloorPlan() {
  const scope = useScope();
  return useQuery({ queryKey: floorPlanKey(scope), queryFn: () => api.floorPlan(scope), staleTime: 5 * 60_000 });
}
