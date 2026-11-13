import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { i18n as I18n } from 'i18next';
import { type ReactNode, useEffect } from 'react';
import { I18nextProvider, useTranslation } from 'react-i18next';
import { setApiEvents } from '../lib/api/client';
import { ToastProvider, useToast } from '../ui/Toast';

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: (count, error) => count < 2 && !(error instanceof Error && error.name === 'ApiError') },
      mutations: { retry: false },
    },
  });
}

interface Props {
  i18n: I18n;
  queryClient: QueryClient;
  /** Navigation outside React components (the router's navigate). */
  navigate: (to: string) => void;
  /** Current path + query, to come back after signing in again. */
  currentPath: () => string;
  children: ReactNode;
}

/**
 * App-wide reactions to the API (acceptances 1 and 2):
 * - 401 on a signed-in request: forget all data and go to sign-in with a message;
 * - 409 on a change: say so and refresh every query, so the screen shows the current data.
 */
function ApiEvents({ queryClient, navigate, currentPath }: Omit<Props, 'i18n' | 'children'>) {
  const { t } = useTranslation();
  const toast = useToast();
  useEffect(() => {
    setApiEvents({
      onSessionEnded: () => {
        queryClient.clear();
        const params = new URLSearchParams({ reason: 'ended', next: currentPath() });
        navigate(`/login?${params.toString()}`);
      },
      onConflict: () => {
        toast.show(t('errors.CONFLICT'));
        void queryClient.invalidateQueries();
      },
    });
    return () => setApiEvents({});
  }, [queryClient, navigate, currentPath, toast, t]);
  return null;
}

export function AppProviders({ i18n, queryClient, navigate, currentPath, children }: Props) {
  return (
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <ApiEvents queryClient={queryClient} navigate={navigate} currentPath={currentPath} />
          {children}
        </ToastProvider>
      </QueryClientProvider>
    </I18nextProvider>
  );
}
