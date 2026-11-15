import type { Reservation } from '@guestit/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useRef } from 'react';
import { useCurrent } from '../../app/LocationContext';
import { newIdempotencyKey } from '../../lib/api/client';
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

export function useReservations(date: string) {
  const scope = useScope();
  return useQuery({ queryKey: reservationKeys.day(scope, date), queryFn: () => api.reservations(scope, date) });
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
    queryFn: () => api.reservationHistory(scope, reservation!.id, reservation!.createdAt),
    enabled: enabled && reservation !== null,
  });
}

/**
 * The Idempotency-Key of one submit (block B17; BUILD-PLAN: "one
 * Idempotency-Key per submit makes a double click harmless"). The key stays
 * the same until the server gave a definite answer — a double click or a
 * retry after a lost connection repeats the same change — and is renewed
 * after it, so a corrected form is a new change.
 */
export function useSubmitKey() {
  const key = useRef(newIdempotencyKey());
  const inFlight = useRef(false);
  const current = useCallback(() => key.current, []);
  const renew = useCallback(() => {
    key.current = newIdempotencyKey();
  }, []);
  /**
   * Runs one submit at a time: a second click while the first is on its way
   * does nothing, even before the screen has re-rendered the disabled button.
   */
  const once = useCallback((run: () => Promise<unknown>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    void run()
      .catch(() => undefined) // the mutation's onError shows the problem
      .finally(() => {
        inFlight.current = false;
      });
  }, []);
  return { current, renew, once };
}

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

/** A status command on one reservation: refresh afterwards, whatever the answer. */
export function useReservationCommand<T>(run: (scope: Scope, reservation: Reservation) => Promise<T>) {
  const scope = useScope();
  const refresh = useRefreshReservations();
  return useMutation({ mutationFn: (reservation: Reservation) => run(scope, reservation), onSettled: refresh });
}
