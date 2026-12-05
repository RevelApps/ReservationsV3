import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api/endpoints';
import { useCan } from '../../lib/session/permissions';
import { useScope } from '../reservations/queries';

export const messagesKey = (locationId: string) => ['messages', locationId] as const;

/** The location's conversations; refreshed every 30 seconds so new texts show without reloading. */
export function useConversations() {
  const scope = useScope();
  const can = useCan();
  return useQuery({
    queryKey: messagesKey(scope.locationId),
    queryFn: () => api.conversations(scope),
    enabled: can('guest.read'),
    refetchInterval: 30_000,
  });
}
