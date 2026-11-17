import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api/endpoints';

/** Query keys and reads of the Guestit Admin console (block B27a). */
export const ADMIN_KEY = ['admin'] as const;

export const useAdminOrganisations = (enabled = true) =>
  useQuery({ queryKey: [...ADMIN_KEY, 'organisations'], queryFn: api.adminOrganisations, enabled });

export const useMySupportAccess = (enabled: boolean) =>
  useQuery({ queryKey: [...ADMIN_KEY, 'support', 'mine'], queryFn: api.mySupportAccess, enabled });

export const useAllSupportAccess = (enabled: boolean) =>
  useQuery({ queryKey: [...ADMIN_KEY, 'support', 'all'], queryFn: api.allSupportAccess, enabled });
