import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { PlaceholderPage } from '../features/placeholder/PlaceholderPage';
import { ConsoleErrorReporter, installGlobalErrorHandlers } from '../lib/observability';
import { createI18n } from '../lib/i18n';

// Staff entry point. Routes /l/:locationId/…, /org/…, /admin/… and the auth
// guard arrive in block B16.
const router = createBrowserRouter([{ path: '*', element: <PlaceholderPage variant="staff" /> }]);
installGlobalErrorHandlers(new ConsoleErrorReporter('staff'));
const queryClient = new QueryClient();
const i18n = createI18n();

const root = document.getElementById('root');
if (!root) throw new Error('#root missing');

createRoot(root).render(
  <StrictMode>
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nextProvider>
  </StrictMode>,
);
