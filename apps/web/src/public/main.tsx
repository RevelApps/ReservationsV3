import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { PlaceholderPage } from '../features/placeholder/PlaceholderPage';
import { ConsoleErrorReporter, installGlobalErrorHandlers } from '../lib/observability';
import { createI18n, localeFromBrowser } from '../lib/i18n';

// Public booking entry point (reserve.guestit.com/book/<slug>, decision B17).
// Must never import from src/staff. The booking flow arrives in block B37.
const router = createBrowserRouter([{ path: '*', element: <PlaceholderPage variant="public" /> }]);
installGlobalErrorHandlers(new ConsoleErrorReporter('public'));
const queryClient = new QueryClient();
const i18n = createI18n(localeFromBrowser(navigator.languages));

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
