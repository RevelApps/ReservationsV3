/**
 * Error-monitoring port (decision T13). api, worker and web report unexpected
 * errors through this interface only.
 *
 * The EU-hosted vendor is not chosen yet (register DR-08). Until it is, the
 * reporters write a redacted error record to the log or the console, and a
 * configured ERROR_MONITORING_DSN stops start-up: a DSN without an adapter
 * would otherwise look like working monitoring while nothing is sent.
 */
export interface ErrorContext {
  correlationId?: string;
  /** What was running, e.g. `http GET /health/ready` or a job name. */
  operation?: string;
}

export interface ErrorReporter {
  captureException(error: unknown, context?: ErrorContext): void;
}

export class ErrorMonitoringNotConfiguredError extends Error {
  constructor() {
    super(
      'ERROR_MONITORING_DSN is set, but no error-monitoring adapter is installed yet ' +
        '(vendor pending, register DR-08). Unset it, or add the adapter behind the ErrorReporter port.',
    );
    this.name = 'ErrorMonitoringNotConfiguredError';
  }
}

/** Throws when a DSN is configured but no vendor adapter exists. */
export function assertErrorMonitoringConfig(dsn: string | undefined): void {
  if (dsn !== undefined && dsn.trim() !== '') throw new ErrorMonitoringNotConfiguredError();
}
