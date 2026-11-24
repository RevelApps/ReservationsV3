import '../lib/zod-jitless';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { AppProviders, createQueryClient } from '../app/providers';
import { routes } from '../app/routes';
import { installGlobalErrorHandlers, MonitoringErrorReporter, startErrorMonitoring } from '../lib/observability';
import { createI18n } from '../lib/i18n';
import { uiLocale } from '../lib/session/browser-memory';
import '../styles/tokens.css';
import '../styles/base.css';
import '../styles/auth.css';
import '../styles/shell.css';
import '../styles/reservations.css';
import '../styles/settings.css';
import '../styles/reports.css';
import '../styles/attachments.css';
import '../styles/admin.css';
import '../styles/cms.css';
import '../styles/theme-tokens.css';
import '../styles/staff-theme.css';
import '../styles/responsive.css';

// Staff entry point (decision DR-30): workspace, HQ and Guestit Admin.
// Errors go to the console and, when the server switches it on, to error monitoring (block B26, DR-107 c).
const reporter = new MonitoringErrorReporter('staff');
installGlobalErrorHandlers(reporter);
void startErrorMonitoring(reporter);
const router = createBrowserRouter(routes);
const queryClient = createQueryClient();
// The language last chosen in this browser; after sign-in the user's own setting applies.
const i18n = createI18n(uiLocale.get() ?? undefined);

const root = document.getElementById('root');
if (!root) throw new Error('#root missing');

createRoot(root).render(
  <StrictMode>
    <AppProviders
      i18n={i18n}
      queryClient={queryClient}
      navigate={(to) => void router.navigate(to, { replace: true })}
      currentPath={() => `${router.state.location.pathname}${router.state.location.search}`}
    >
      <RouterProvider router={router} />
    </AppProviders>
  </StrictMode>,
);
