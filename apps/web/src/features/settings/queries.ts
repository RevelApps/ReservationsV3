import type { Me } from '@guestit/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { errorKey, isCode } from '../../lib/api/messages';
import { useToast } from '../../ui/Toast';
import { useCan } from '../../lib/session/permissions';
import { useScope } from '../reservations/queries';
import { ALL_SECTIONS, canManage, type SectionKey } from './sections';

/**
 * Data of the settings screens (block B22a). Every key starts with
 * ['settings', locationId]; a change refreshes the settings and the
 * reservation screens that show phases, offers or attributes.
 */
export function useSettingsKey(...rest: unknown[]) {
  const scope = useScope();
  return ['settings', scope.locationId, ...rest];
}

export function useLocationSettings() {
  const scope = useScope();
  return useQuery({ queryKey: useSettingsKey('location'), queryFn: () => api.locationSettings(scope) });
}

/** FEAT-024 P10 (DR-161 ad): the setup steps; refreshed by every settings save (same key prefix). */
/** FEAT-024 P10 (DR-161 af): the location's reviews with the figures (guest.read). */
export function useReviews(enabled = true) {
  const scope = useScope();
  return useQuery({
    queryKey: useSettingsKey('reviews'),
    queryFn: () => api.reviews(scope),
    enabled: enabled && Boolean(scope.locationId),
    staleTime: 30_000,
  });
}

export function useSetupSteps(enabled = true) {
  const scope = useScope();
  return useQuery({
    queryKey: useSettingsKey('setup-steps'),
    queryFn: () => api.setupSteps(scope),
    enabled: enabled && Boolean(scope.locationId),
    staleTime: 30_000,
  });
}

export function useOrganisationSettings(enabled = true) {
  const scope = useScope();
  return useQuery({
    queryKey: ['settings', 'org', scope.organisationId],
    queryFn: () => api.organisationSettings(scope.organisationId),
    enabled,
  });
}

export function usePhases() {
  const scope = useScope();
  return useQuery({ queryKey: useSettingsKey('phases'), queryFn: () => api.phases(scope), staleTime: 60_000 });
}

export function useTags(kind: 'reservation' | 'guest') {
  const scope = useScope();
  return useQuery({ queryKey: useSettingsKey('tags', kind), queryFn: () => api.tags(scope, kind), staleTime: 60_000 });
}

/** The location's reservation types (block B29): the settings screen and the reservation screens. */
/** FEAT-015: the staff of the location with their permissions. */
export function useStaff() {
  const scope = useScope();
  return useQuery({ queryKey: useSettingsKey('staff'), queryFn: () => api.staff(scope) });
}

export function useReservationTypes(enabled = true) {
  const scope = useScope();
  return useQuery({
    queryKey: useSettingsKey('reservation-types'),
    queryFn: () => api.reservationTypes(scope),
    staleTime: 60_000,
    enabled,
  });
}

export function useOffers(enabled = true) {
  const scope = useScope();
  return useQuery({ queryKey: useSettingsKey('offers'), queryFn: () => api.offers(scope), enabled, staleTime: 60_000 });
}

/** Whether the user holds settings.modify for the whole organisation (HQ's defaults and offers). */
export function canChangeHq(me: Me, organisationId: string): boolean {
  return me.memberships.some(
    (m) =>
      (m.scope === 'platform' || (m.scope === 'organisation' && m.organisationId === organisationId)) &&
      m.permissions.includes('settings.modify'),
  );
}

export function useCanChangeHq(): boolean {
  const { me, location } = useCurrent();
  return canChangeHq(me, location.organisationId);
}

/**
 * A settings change: on success the settings (and the reservation screens)
 * reload and a toast confirms; a stale version reloads and says so; other
 * errors show their message. Field errors stay with the caller.
 */
export function useSettingsMutation<T, R>(fn: (value: T) => Promise<R>, options: { saved?: string } = {}) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const scope = useScope();
  return useMutation({
    mutationFn: fn,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['settings', scope.locationId] }),
        queryClient.invalidateQueries({ queryKey: ['settings', 'org', scope.organisationId] }),
        queryClient.invalidateQueries({ queryKey: ['reservations', scope.locationId] }),
      ]);
      toast.show(options.saved ?? t('settings.saved'));
    },
    onError: async (error) => {
      if (isCode(error, 'STALE_VERSION')) {
        await queryClient.invalidateQueries({ queryKey: ['settings'] });
        toast.show(t('settings.stale'));
        return;
      }
      if (isCode(error, 'VALIDATION_FAILED')) return;
      const code = error instanceof Error && 'code' in error ? String((error as { code: string }).code) : '';
      toast.show(code.endsWith('_IN_USE') ? t(`settings.inUse.${code}`) : t(errorKey(error)));
    },
  });
}

/** The first settings screen this user may open (the gear in the navigation), or null. */
export function useFirstSection(): SectionKey | null {
  const can = useCan();
  const hq = useCanChangeHq();
  return ALL_SECTIONS.find((s) => (s.key === 'hq' ? hq : canManage(can) && can(s.read)))?.key ?? null;
}
