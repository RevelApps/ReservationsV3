import { Global, Module } from '@nestjs/common';
import { createErrorReporter, createLogger, type ErrorReporter, type Logger } from '@guestit/observability/node';

/** Injection tokens for the JSON logger and the error reporter (block B02). */
export const LOGGER = Symbol('LOGGER');
export const ERROR_REPORTER = Symbol('ERROR_REPORTER');

let processLogger: Logger | undefined;

/** One logger per process: main.ts uses it before Nest starts, DI afterwards. */
export function apiLogger(): Logger {
  processLogger ??= createLogger({ service: 'api', level: process.env.LOG_LEVEL });
  return processLogger;
}

@Global()
@Module({
  providers: [
    {
      provide: LOGGER,
      useFactory: apiLogger,
    },
    {
      provide: ERROR_REPORTER,
      // Logs every report; with ERROR_MONITORING_DSN also sends it (block B26, DR-107 c). An invalid DSN stops start-up.
      useFactory: (logger: Logger): ErrorReporter =>
        createErrorReporter({ dsn: process.env.ERROR_MONITORING_DSN, logger, service: 'api' }),
      inject: [LOGGER],
    },
  ],
  exports: [LOGGER, ERROR_REPORTER],
})
export class ObservabilityModule {}
