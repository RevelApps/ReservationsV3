import { redact, type ErrorContext, type ErrorReporter } from '@guestit/observability';

/**
 * Browser error reporting (block B02, decision T13). The EU-hosted vendor is
 * still open (register DR-08); until its adapter exists behind this port,
 * unexpected errors are written to the console as one redacted JSON record.
 * No personal data: the record passes through the shared redaction list.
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
