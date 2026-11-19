import { redact, scrubText } from './redaction.ts';

/**
 * Error-monitoring port (decision T13). api, worker and web report unexpected
 * errors through this interface only.
 *
 * Since block B26 (register DR-107 c) the reporters speak the Sentry protocol
 * when `ERROR_MONITORING_DSN` is set: every report is still written as a
 * redacted record to the log (or the console), and is also sent, scrubbed, to
 * the monitoring service the DSN names. The vendor itself is a launch step
 * (DR-08, DR-106 b): Sentry's EU region or a self-hosted GlitchTip speak the
 * same protocol. Unset, nothing leaves the process.
 */
export interface ErrorContext {
  correlationId?: string;
  /** What was running, e.g. `http GET /health/ready` or a job name. */
  operation?: string;
}

export interface ErrorReporter {
  captureException(error: unknown, context?: ErrorContext): void;
  /** Waits until queued reports are sent (at most `timeoutMs`); true when nothing is left. */
  flush?(timeoutMs: number): Promise<boolean>;
}

export class InvalidErrorMonitoringDsnError extends Error {
  constructor() {
    super(
      'ERROR_MONITORING_DSN is not a valid Sentry-protocol DSN ' +
        '(https://<public key>@<host>/<project id>). Unset it, or set the DSN of the monitoring project.',
    );
    this.name = 'InvalidErrorMonitoringDsnError';
  }
}

/**
 * The configured DSN, or null when monitoring is off (unset or empty). A value
 * that is not a Sentry-protocol DSN stops start-up: a wrong DSN would
 * otherwise look like working monitoring while nothing arrives. The DSN itself
 * is never written to a log or an error message.
 */
export function parseErrorMonitoringDsn(dsn: string | undefined): string | null {
  const value = dsn?.trim() ?? '';
  if (value === '') return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new InvalidErrorMonitoringDsnError();
  }
  const project = url.pathname.split('/').filter(Boolean).pop() ?? '';
  if (!['https:', 'http:'].includes(url.protocol) || url.username === '' || !/^\d+$/.test(project)) {
    throw new InvalidErrorMonitoringDsnError();
  }
  return value;
}

/** Stops start-up when a DSN is configured but invalid (api and worker, before anything else runs). */
export function assertErrorMonitoringConfig(dsn: string | undefined): void {
  parseErrorMonitoringDsn(dsn);
}

/** The parts of a Sentry event the scrubber touches (structural; no SDK import). */
export interface MonitoringEvent {
  message?: string;
  exception?: { values?: { type?: string; value?: string }[] };
  request?: unknown;
  user?: unknown;
  breadcrumbs?: unknown;
  extra?: Record<string, unknown>;
  contexts?: Record<string, unknown>;
  tags?: Record<string, unknown>;
  server_name?: string;
}

/**
 * What is sent leaves through the same redaction as the logs: error messages
 * are scrubbed (email addresses, phone numbers, tokens), extra data and
 * contexts pass the redaction list, and request data, the user and
 * breadcrumbs are dropped — none is needed to find a bug, and each can carry
 * personal data. The host name is not sent either.
 */
export function scrubMonitoringEvent<T extends MonitoringEvent>(event: T): T {
  const scrubbed: T = { ...event };
  if (scrubbed.message !== undefined) scrubbed.message = scrubText(scrubbed.message);
  if (scrubbed.exception?.values) {
    scrubbed.exception = {
      ...scrubbed.exception,
      values: scrubbed.exception.values.map((value) => ({
        ...value,
        ...(value.value === undefined ? {} : { value: scrubText(value.value) }),
      })),
    };
  }
  delete scrubbed.request;
  delete scrubbed.user;
  delete scrubbed.breadcrumbs;
  delete scrubbed.server_name;
  if (scrubbed.extra) scrubbed.extra = redact(scrubbed.extra) as Record<string, unknown>;
  if (scrubbed.contexts) scrubbed.contexts = redact(scrubbed.contexts) as Record<string, unknown>;
  if (scrubbed.tags) scrubbed.tags = redact(scrubbed.tags) as Record<string, unknown>;
  return scrubbed;
}
