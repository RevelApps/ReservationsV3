import type {
  MarketingAudienceFilters,
  MarketingAutomation,
  MarketingAutomationList,
  MarketingAutomationKind,
  MarketingAutomationStatus,
  MarketingCampaignStatus,
  MarketingChannel,
} from '@guestit/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { api } from '../../lib/api/endpoints';
import { useScope } from '../reservations/queries';

/**
 * Data of the marketing screens (FEAT-026 P1). Every key starts with
 * ['marketing', locationId]; a change refreshes the lists and the open
 * campaign together. The organisation's sender settings live under
 * ['settings', 'org', organisationId, 'marketing'].
 */
export function useMarketingKey(...rest: unknown[]) {
  const scope = useScope();
  return ['marketing', scope.locationId, ...rest];
}

export function useRefreshMarketing() {
  const queryClient = useQueryClient();
  const scope = useScope();
  return useCallback(
    () => queryClient.invalidateQueries({ queryKey: ['marketing', scope.locationId] }),
    [queryClient, scope.locationId],
  );
}

export function useCampaigns() {
  const scope = useScope();
  return useQuery({ queryKey: useMarketingKey('campaigns'), queryFn: () => api.marketingCampaigns(scope) });
}

export function useCampaign(id: string | null) {
  const scope = useScope();
  return useQuery({
    queryKey: useMarketingKey('campaign', id),
    queryFn: () => api.marketingCampaign(scope, id ?? ''),
    enabled: id !== null,
  });
}

export function useAudiences() {
  const scope = useScope();
  return useQuery({ queryKey: useMarketingKey('audiences'), queryFn: () => api.marketingAudiences(scope) });
}

/** The live count of a filter (FEAT-026 § 3): consent always applies, so `reachable` never exceeds it. */
export function useAudienceCount(filters: MarketingAudienceFilters | null, channel: MarketingChannel = 'email') {
  const scope = useScope();
  return useQuery({
    queryKey: useMarketingKey('count', filters, channel),
    queryFn: () => api.previewMarketingAudience(scope, filters ?? {}, channel),
    enabled: filters !== null,
    staleTime: 30_000,
  });
}

export function usePreview(id: string, language: string, enabled: boolean) {
  const scope = useScope();
  return useQuery({
    queryKey: useMarketingKey('preview', id, language),
    queryFn: () => api.marketingPreview(scope, id, language),
    enabled,
  });
}

export function useResults(id: string, enabled: boolean) {
  const scope = useScope();
  return useQuery({
    queryKey: useMarketingKey('results', id),
    queryFn: () => api.marketingResults(scope, id),
    enabled,
  });
}

export function useMarketingImages(enabled: boolean) {
  const scope = useScope();
  return useQuery({
    queryKey: useMarketingKey('images'),
    queryFn: () => api.marketingImages(scope),
    enabled,
  });
}

/** The sender as the composer shows it here (marketing.read). */
export function useLocationSender() {
  const scope = useScope();
  return useQuery({
    queryKey: useMarketingKey('sender'),
    queryFn: () => api.locationMarketingSettings(scope),
    staleTime: 60_000,
  });
}

/** FEAT-026 P2 (DR-176): the location's SMS budget, use, price and the signed-in user's test number. */
export function useMarketingSms(enabled = true) {
  const scope = useScope();
  return useQuery({ queryKey: useMarketingKey('sms'), queryFn: () => api.marketingSms(scope), enabled });
}

export function marketingSettingsKey(organisationId: string) {
  return ['settings', 'org', organisationId, 'marketing'];
}

export function useMarketingSettings() {
  const scope = useScope();
  return useQuery({
    queryKey: marketingSettingsKey(scope.organisationId),
    queryFn: () => api.marketingSettings(scope.organisationId),
  });
}

export const STATUS_PILL: Record<MarketingCampaignStatus, string> = {
  draft: 'neu',
  awaiting_approval: 'cau',
  scheduled: 'info',
  sending: 'info',
  sent: 'pos',
  cancelled: 'neu',
};

export const STATUS_LABEL: Record<MarketingCampaignStatus, string> = {
  draft: 'mkt.status.draft',
  awaiting_approval: 'mkt.status.awaiting_approval',
  scheduled: 'mkt.status.scheduled',
  sending: 'mkt.status.sending',
  sent: 'mkt.status.sent',
  cancelled: 'mkt.status.cancelled',
};

/** FEAT-026 P3 (DR-177): the location's automations (win-back, thank-you), never saved = the defaults. */
export function useAutomations() {
  const scope = useScope();
  return useQuery({ queryKey: useMarketingKey('automations'), queryFn: () => api.marketingAutomations(scope) });
}

export function useAutomationPreview(
  kind: MarketingAutomationKind,
  language: string,
  channel: MarketingChannel,
  enabled: boolean,
) {
  const scope = useScope();
  return useQuery({
    queryKey: useMarketingKey('automation-preview', kind, language, channel),
    queryFn: () => api.marketingAutomationPreview(scope, kind, language, channel),
    enabled,
  });
}

export function useAutomationResults(kind: MarketingAutomationKind, enabled: boolean) {
  const scope = useScope();
  return useQuery({
    queryKey: useMarketingKey('automation-results', kind),
    queryFn: () => api.marketingAutomationResults(scope, kind),
    enabled,
  });
}

export const AUTOMATION_STATUS_PILL: Record<MarketingAutomationStatus, string> = {
  off: 'neu',
  awaiting_approval: 'cau',
  on: 'pos',
};

/** Puts a saved or switched automation into the list at once, so the next action carries its new version. */
export function useApplyAutomation() {
  const queryClient = useQueryClient();
  const scope = useScope();
  return useCallback(
    (saved: MarketingAutomation) =>
      queryClient.setQueryData<MarketingAutomationList>(['marketing', scope.locationId, 'automations'], (old) =>
        old ? { items: old.items.map((a) => (a.kind === saved.kind ? saved : a)) } : old,
      ),
    [queryClient, scope.locationId],
  );
}
