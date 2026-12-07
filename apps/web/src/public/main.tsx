import '../lib/zod-jitless';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { installGlobalErrorHandlers, MonitoringErrorReporter, startErrorMonitoring } from '../lib/observability';
import { createI18n } from '../lib/i18n';
import { uiLocale } from '../lib/session/browser-memory';
import { guestLanguage, initialGuestLanguage } from './language';
import { publicRoutes } from './routes';
import '../styles/entry-public.css';

// Public booking entry point (book.guestit.nl, decision B17 as changed by CHG-003; register
// DR-30; ADR 0012): /book/<slug> and /manage/<token>. It must never import
// from src/staff, src/app or the staff features (src/public/boundary.test.ts).
const router = createBrowserRouter(publicRoutes);
// Errors go to the console and, when the server switches it on, to error monitoring (block B26, DR-107 c).
const reporter = new MonitoringErrorReporter('public');
installGlobalErrorHandlers(reporter);
void startErrorMonitoring(reporter);
// Availability is indicative and changes by the minute: no long caching, no retries of writes.
const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1 } } });
// The embed's language, else the one chosen in this browser, else the browser's, else the location's (FEAT-019).
const first = initialGuestLanguage(window.location.search, uiLocale.get(), navigator.languages);
guestLanguage.set(first.source);
const i18n = createI18n(first.locale);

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
