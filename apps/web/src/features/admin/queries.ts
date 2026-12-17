import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api/endpoints';

/** Query keys and reads of the Guestit Admin console (blocks B27a, B27b). */
export const ADMIN_KEY = ['admin'] as const;

export const useAdminOrganisations = (enabled = true) =>
  useQuery({ queryKey: [...ADMIN_KEY, 'organisations'], queryFn: api.adminOrganisations, enabled });

export const useMySupportAccess = (enabled: boolean) =>
  useQuery({ queryKey: [...ADMIN_KEY, 'support', 'mine'], queryFn: api.mySupportAccess, enabled });

export const useAllSupportAccess = (enabled: boolean) =>
  useQuery({ queryKey: [...ADMIN_KEY, 'support', 'all'], queryFn: api.allSupportAccess, enabled });

// Block B27b.
export const useAdminLocations = (enabled: boolean) =>
  useQuery({ queryKey: [...ADMIN_KEY, 'locations'], queryFn: api.adminLocations, enabled });

export const useExternalLinks = (enabled: boolean) =>
  useQuery({ queryKey: [...ADMIN_KEY, 'links'], queryFn: api.externalLinks, enabled });

export const useAdminPosConnections = (enabled: boolean) =>
  useQuery({ queryKey: [...ADMIN_KEY, 'pos'], queryFn: api.adminPosConnections, enabled });

// FEAT-027 part 7: the AI import (import.execute on a Guestit role).
export const useAdminImportUsage = (days: number, enabled: boolean) =>
  useQuery({ queryKey: [...ADMIN_KEY, 'imports', 'usage', days], queryFn: () => api.adminImportUsage(days), enabled });
export const useAdminFailedImports = (enabled: boolean) =>
  useQuery({ queryKey: [...ADMIN_KEY, 'imports', 'failed'], queryFn: api.adminFailedImports, enabled });
export const useAdminImportTemplates = (enabled: boolean) =>
  useQuery({ queryKey: [...ADMIN_KEY, 'imports', 'templates'], queryFn: api.adminImportTemplates, enabled });
export const useImportAiSetting = (enabled: boolean) =>
  useQuery({ queryKey: [...ADMIN_KEY, 'imports', 'setting'], queryFn: api.importAiSetting, enabled });
// FEAT-025 (DR-171 j): one location's PAY. sales location.
export const useLocationPaymentSettings = (locationId: string, enabled: boolean) =>
  useQuery({
    queryKey: [...ADMIN_KEY, 'payment-settings', locationId],
    queryFn: () => api.locationPaymentSettings(locationId),
    enabled: enabled && locationId !== '',
  });

// Block B36: the SMS usage of one month (the current month when none is given).
export const useSmsUsage = (month: string | undefined, enabled: boolean) =>
  useQuery({ queryKey: [...ADMIN_KEY, 'sms-usage', month ?? 'current'], queryFn: () => api.smsUsage(month), enabled });
