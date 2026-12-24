import type { Reservation } from '@guestit/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import { useCurrent } from '../../app/LocationContext';
import { api, type Scope } from '../../lib/api/endpoints';

/** The organisation and location of the current screen. */
export function useScope(): Scope {
  const { location } = useCurrent();
  return useMemo(
    () => ({ organisationId: location.organisationId, locationId: location.id }),
    [location.organisationId, location.id],
  );
}

export const reservationKeys = {
  all: (scope: Scope) => ['reservations', scope.locationId] as const,
  day: (scope: Scope, date: string) => ['reservations', scope.locationId, date] as const,
  history: (scope: Scope, id: string) => ['reservation-history', scope.locationId, id] as const,
};

export function useReservations(date: string, refetchInterval: number | false = false) {
  const scope = useScope();
  return useQuery({
    queryKey: reservationKeys.day(scope, date),
    queryFn: () => api.reservations(scope, date),
    refetchInterval,
  });
}

/** FEAT-024 P3: the Week and Month views (one request per visible period). */
export function useDaySummary(from: string, to: string, enabled: boolean) {
  const scope = useScope();
  return useQuery({
    queryKey: ['day-summary', scope.locationId, from, to],
    queryFn: () => api.daySummary(scope, from, to),
    staleTime: 30_000,
    enabled,
  });
}

export function useOperationalDay(date: string) {
  const scope = useScope();
  return useQuery({
    queryKey: ['operational-day', scope.locationId, date],
    queryFn: () => api.operationalDay(scope, date),
    staleTime: 60_000,
  });
}

export function useFloor(date: string) {
  const scope = useScope();
  return useQuery({
    queryKey: ['floor', scope.locationId, date],
    queryFn: () => api.floor(scope, date),
    staleTime: 60_000,
  });
}

export function useHistory(reservation: Reservation | null, enabled: boolean) {
  const scope = useScope();
  return useQuery({
    queryKey: reservationKeys.history(scope, reservation?.id ?? 'none'),
    // FEAT-016 item 9: the entries of the activity log for this reservation, with names and values.
    queryFn: () => api.activity(scope, { reservation: reservation!.id, limit: 200 }),
    enabled: enabled && reservation !== null,
  });
}

/** Block B37: moved to lib/api so the public booking pages share it; re-exported for the staff screens. */
export { useSubmitKey } from '../../lib/api/submit-key';

/** Refreshes everything a reservation change can affect: the day lists, history and waitlist. */
export function useRefreshReservations() {
  const queryClient = useQueryClient();
  const scope = useScope();
  return useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: reservationKeys.all(scope) }),
      queryClient.invalidateQueries({ queryKey: ['reservation-history', scope.locationId] }),
      queryClient.invalidateQueries({ queryKey: ['waitlist', scope.locationId] }),
    ]);
  }, [queryClient, scope]);
}

/** The floor again, when a combination was added while the screen was open (DR-207). */
export function useRefreshFloor() {
  const queryClient = useQueryClient();
  const scope = useScope();
  return useCallback(
    () => queryClient.invalidateQueries({ queryKey: ['floor', scope.locationId] }),
    [queryClient, scope],
  );
}

/** A status command on one reservation: refresh afterwards, whatever the answer. */
export function useReservationCommand<T>(run: (scope: Scope, reservation: Reservation) => Promise<T>) {
  const scope = useScope();
  const refresh = useRefreshReservations();
  return useMutation({ mutationFn: (reservation: Reservation) => run(scope, reservation), onSettled: refresh });
}
