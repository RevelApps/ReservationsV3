import { ClientConfig, MONITORING_TUNNEL_PATH } from '@guestit/contracts';
import { redact, scrubMonitoringEvent, type ErrorContext, type ErrorReporter } from '@guestit/observability';
import { API_BASE } from '../api/client';

/**
 * Browser error reporting (block B02, decision T13). Unexpected errors are
 * written to the console as one redacted JSON record. No personal data: the
 * record passes through the shared redaction list. Since block B26 (register
 * DR-107 c) `MonitoringErrorReporter` also sends them to error monitoring
 * when the server says it is on (`GET /client-config`).
 */
export class ConsoleErrorReporter implements ErrorReporter {
  constructor(private readonly app: 'staff' | 'public') {}

  captureException(error: unknown, context: ErrorContext = {}): void {
    const record = redact({
      level: 'error',
      errorReport: true,
      app: this.app,
      operation: context.operation,
      correlationId: context.correlationId,
      err: error,
    });
    console.error(JSON.stringify(record));
  }
}

/** Reports uncaught errors and unhandled promise rejections of the page. */
export function installGlobalErrorHandlers(reporter: ErrorReporter, target: Window = window): () => void {
  const onError = (event: ErrorEvent) =>
    reporter.captureException(event.error ?? event.message, { operation: 'window.error' });
  const onRejection = (event: PromiseRejectionEvent) =>
    reporter.captureException(event.reason, { operation: 'window.unhandledrejection' });
  target.addEventListener('error', onError);
  target.addEventListener('unhandledrejection', onRejection);
  return () => {
    target.removeEventListener('error', onError);
    target.removeEventListener('unhandledrejection', onRejection);
  };
}

/** The part of a Sentry scope the reporter uses (structural, so tests need no SDK). */
export interface MonitoringScope {
  clone(): MonitoringScope;
  setTag(key: string, value: string): void;
  captureException(error: unknown): string;
}

/** At most this many reports wait while the configuration is being read; later ones are only logged. */
const PENDING_LIMIT = 10;

/**
 * Logs every report to the console and, once error monitoring is switched on
 * (`enable`), sends it too, tagged with the app and the operation. Reports made
 * before the configuration arrived wait (up to ten) and are sent on `enable`;
 * `disable` drops them when monitoring is off.
 */
export class MonitoringErrorReporter implements ErrorReporter {
  private readonly log: ConsoleErrorReporter;
  private scope: MonitoringScope | null = null;
  private pending: [unknown, ErrorContext][] | null = [];

  constructor(private readonly app: 'staff' | 'public') {
    this.log = new ConsoleErrorReporter(app);
  }

  captureException(error: unknown, context: ErrorContext = {}): void {
    this.log.captureException(error, context);
    if (this.scope) this.send(this.scope, error, context);
    else if (this.pending && this.pending.length < PENDING_LIMIT) this.pending.push([error, context]);
  }

  enable(scope: MonitoringScope): void {
    scope.setTag('app', this.app);
    this.scope = scope;
    for (const [error, context] of this.pending ?? []) this.send(scope, error, context);
    this.pending = null;
  }

  disable(): void {
    this.pending = null;
  }

  private send(scope: MonitoringScope, error: unknown, context: ErrorContext): void {
    const local = scope.clone();
    if (context.operation) local.setTag('operation', context.operation);
    if (context.correlationId) local.setTag('correlationId', context.correlationId);
    local.captureException(error);
  }
}

/**
 * Reads `GET /client-config`; when error monitoring is on, loads the Sentry
 * SDK (only then: it is not in the start bundle) and enables the reporter
 * with a dedicated client — no default integrations (no breadcrumbs, no
 * fetch or console hooks, no session replay), no tracing, and every event
 * scrubbed by the shared rules before it leaves. Reports go through the api's
 * relay (`tunnel`), so the pages' policy keeps `connect-src 'self'` (DR-108 c).
 * Any failure leaves the reporter on the console only.
 */
export async function startErrorMonitoring(
  reporter: MonitoringErrorReporter,
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const response = await fetcher(`${API_BASE}/client-config`, { credentials: 'same-origin' });
    const config = response.ok ? ClientConfig.safeParse(await response.json()) : null;
    const monitoring = config?.success ? config.data.errorMonitoring : null;
    if (!monitoring) {
      reporter.disable();
      return false;
    }
    const sentry = await import('@sentry/react');
    const client = new sentry.BrowserClient({
      dsn: monitoring.dsn,
      environment: monitoring.environment ?? undefined,
      release: monitoring.release ?? undefined,
      integrations: [],
      maxBreadcrumbs: 0,
      stackParser: sentry.defaultStackParser,
      transport: sentry.makeFetchTransport,
      tunnel: `${API_BASE}${MONITORING_TUNNEL_PATH}`,
      beforeSend: (event) => scrubMonitoringEvent(event),
    });
    client.init();
    const scope = new sentry.Scope();
    scope.setClient(client);
    reporter.enable(scope);
    return true;
  } catch {
    reporter.disable();
    return false;
  }
}
