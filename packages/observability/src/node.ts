// Node part of the observability baseline (block B02): JSON logging with a
// correlation id on every line, the Nest logger adapter, the log-backed error
// reporter and process-level error handlers. Used by api and worker.
import { AsyncLocalStorage } from 'node:async_hooks';
import { NodeClient, Scope, defaultStackParser, makeNodeTransport } from '@sentry/node';
import { pino, stdTimeFunctions, type DestinationStream } from 'pino';
import { newCorrelationId } from './correlation.ts';
import {
  type ErrorContext,
  type ErrorReporter,
  parseErrorMonitoringDsn,
  scrubMonitoringEvent,
} from './error-reporter.ts';
import { redact, scrubText } from './redaction.ts';

export * from './index.ts';

// ---------------------------------------------------------------- context

interface RequestContext {
  correlationId: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

/** Runs `fn` with a correlation id that every log line inside it carries. */
export function runWithCorrelationId<T>(correlationId: string, fn: () => T): T {
  return storage.run({ correlationId }, fn);
}

export function currentCorrelationId(): string | undefined {
  return storage.getStore()?.correlationId;
}

// ---------------------------------------------------------------- logger

export const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];
type WritableLevel = Exclude<LogLevel, 'silent'>;

/**
 * Structured fields (docs/engineering/OBSERVABILITY.md): operation, outcome,
 * durationMs; organisationId, locationId and actorType arrive with the
 * blocks that introduce tenants and sign-in.
 */
export interface LogFields {
  operation?: string;
  outcome?: string;
  durationMs?: number;
  correlationId?: string;
  [key: string]: unknown;
}

export interface Logger {
  readonly level: LogLevel;
  fatal(message: string, fields?: LogFields): void;
  error(message: string, fields?: LogFields): void;
  warn(message: string, fields?: LogFields): void;
  info(message: string, fields?: LogFields): void;
  debug(message: string, fields?: LogFields): void;
  trace(message: string, fields?: LogFields): void;
}

export interface LoggerOptions {
  /** `api` or `worker`; written on every line. */
  service: string;
  /** LOG_LEVEL; default `info`. An unknown value stops start-up. */
  level?: string;
  /** Where lines go; default stdout. Tests pass an in-memory stream. */
  destination?: DestinationStream;
  /** Correlation id for lines outside any request or job (start-up, shutdown). */
  processCorrelationId?: string;
}

export function resolveLogLevel(value: string | undefined): LogLevel {
  const level = (value ?? '').trim() || 'info';
  if (!(LOG_LEVELS as readonly string[]).includes(level)) {
    throw new Error(`LOG_LEVEL "${level}" is not one of ${LOG_LEVELS.join(', ')}`);
  }
  return level as LogLevel;
}

/**
 * Every line is one JSON object with `time`, `level`, `service`,
 * `correlationId` and `msg`. Fields and message are redacted
 * (./redaction.ts) before they are written.
 */
export function createLogger(options: LoggerOptions): Logger {
  const level = resolveLogLevel(options.level);
  const processCorrelationId = options.processCorrelationId ?? newCorrelationId();
  const sink = pino(
    {
      level,
      base: { service: options.service },
      messageKey: 'msg',
      timestamp: stdTimeFunctions.isoTime,
      formatters: { level: (label) => ({ level: label }) },
    },
    options.destination,
  );

  const write = (lvl: WritableLevel) => (message: string, fields?: LogFields) => {
    if (!sink.isLevelEnabled(lvl)) return;
    const safe = (fields ? redact(fields) : {}) as LogFields;
    const correlationId =
      typeof fields?.correlationId === 'string' && fields.correlationId
        ? fields.correlationId
        : (currentCorrelationId() ?? processCorrelationId);
    sink[lvl]({ ...safe, correlationId }, scrubText(String(message)));
  };

  return {
    level,
    fatal: write('fatal'),
    error: write('error'),
    warn: write('warn'),
    info: write('info'),
    debug: write('debug'),
    trace: write('trace'),
  };
}

// ---------------------------------------------------------------- Nest adapter

/**
 * Nest's LoggerService shape (structural, so this package does not depend on
 * @nestjs/common). Framework messages — start-up, route mapping, unhandled
 * exceptions — become JSON lines like every other log line.
 */
export class NestJsonLogger {
  constructor(private readonly logger: Logger) {}

  log(message: unknown, ...params: unknown[]): void {
    this.emit('info', message, params);
  }
  warn(message: unknown, ...params: unknown[]): void {
    this.emit('warn', message, params);
  }
  debug(message: unknown, ...params: unknown[]): void {
    this.emit('debug', message, params);
  }
  verbose(message: unknown, ...params: unknown[]): void {
    this.emit('trace', message, params);
  }
  fatal(message: unknown, ...params: unknown[]): void {
    this.emit('fatal', message, params);
  }
  /** Nest calls error(message, stack?, context?). */
  error(message: unknown, ...params: unknown[]): void {
    this.emit('error', message, params);
  }

  private emit(level: WritableLevel, message: unknown, params: unknown[]): void {
    const rest = [...params];
    const context = rest.length > 0 && typeof rest[rest.length - 1] === 'string' ? (rest.pop() as string) : undefined;
    const fields: LogFields = {};
    if (context) fields.context = context;
    const stack = rest.find((p): p is string => typeof p === 'string');
    if (stack) fields.stack = stack;
    const err = rest.find((p) => p instanceof Error);
    if (err) fields.err = err;

    if (message instanceof Error) {
      fields.err = message;
      this.logger[level](message.message, fields);
    } else if (typeof message === 'object' && message !== null) {
      fields.data = message;
      this.logger[level](context ?? 'log', fields);
    } else {
      this.logger[level](String(message), fields);
    }
  }
}

// ---------------------------------------------------------------- errors

/** Writes a redacted error record to the log; always on, with or without monitoring. */
export class LogErrorReporter implements ErrorReporter {
  constructor(private readonly logger: Logger) {}

  captureException(error: unknown, context: ErrorContext = {}): void {
    const fields: LogFields = { outcome: 'error', err: error, errorReport: true };
    if (context.operation) fields.operation = context.operation;
    if (context.correlationId) fields.correlationId = context.correlationId;
    this.logger.error(error instanceof Error ? error.message : 'unexpected error', fields);
  }
}

/** What the Sentry client needs besides the DSN (block B26; register DR-107 c). */
export interface MonitoringOptions {
  /** `api` or `worker`; sent as a tag. */
  service: string;
  /** NODE_ENV: development, test, staging or production. */
  environment?: string;
  /** COMMIT_SHA of the image. */
  release?: string;
  /** Tests replace the network transport. */
  transport?: ConstructorParameters<typeof NodeClient>[0]['transport'];
}

/**
 * Sends each report through a dedicated Sentry client (block B26; register
 * DR-107 c) after writing it to the log. Nothing is instrumented: no default
 * integrations (no HTTP, database or console hooks, no breadcrumbs), no
 * tracing, no request or user data, and every event passes
 * `scrubMonitoringEvent` before it leaves.
 */
export class MonitoringErrorReporter implements ErrorReporter {
  private readonly scope: Scope;

  constructor(
    private readonly log: ErrorReporter,
    private readonly client: NodeClient,
    service: string,
  ) {
    this.scope = new Scope();
    this.scope.setClient(client);
    this.scope.setTag('service', service);
  }

  captureException(error: unknown, context: ErrorContext = {}): void {
    this.log.captureException(error, context);
    const scope = this.scope.clone();
    if (context.operation) scope.setTag('operation', context.operation);
    const correlationId = context.correlationId ?? currentCorrelationId();
    if (correlationId) scope.setTag('correlationId', correlationId);
    scope.captureException(error);
  }

  async flush(timeoutMs: number): Promise<boolean> {
    return this.client.flush(timeoutMs);
  }
}

/**
 * The reporter for api and worker: the log reporter, plus monitoring when
 * ERROR_MONITORING_DSN is set. An invalid DSN stops start-up.
 */
export function createErrorReporter(
  options: { dsn: string | undefined; logger: Logger } & Partial<MonitoringOptions>,
): ErrorReporter {
  const dsn = parseErrorMonitoringDsn(options.dsn);
  const log = new LogErrorReporter(options.logger);
  if (!dsn) return log;
  const client = new NodeClient({
    dsn,
    environment: options.environment ?? process.env.NODE_ENV,
    release: options.release ?? (process.env.COMMIT_SHA || undefined),
    integrations: [],
    maxBreadcrumbs: 0,
    stackParser: defaultStackParser,
    transport: options.transport ?? makeNodeTransport,
    beforeSend: (event) => scrubMonitoringEvent(event),
  });
  client.init();
  options.logger.info('error monitoring on', { operation: 'monitoring.start', outcome: 'ok' });
  return new MonitoringErrorReporter(log, client, options.service ?? 'unknown');
}

/**
 * Reports unhandled rejections and uncaught exceptions. An uncaught
 * exception still ends the process (exit code 1), as Node would.
 */
export function installProcessErrorHandlers(
  reporter: ErrorReporter,
  exit: (code: number) => void = (code) => process.exit(code),
): void {
  process.on('unhandledRejection', (reason) => {
    reporter.captureException(reason, { operation: 'process.unhandledRejection' });
  });
  process.on('uncaughtException', (error) => {
    reporter.captureException(error, { operation: 'process.uncaughtException' });
    // Give the monitoring report up to two seconds to leave before the process ends.
    if (reporter.flush) void reporter.flush(2_000).finally(() => exit(1));
    else exit(1);
  });
}
