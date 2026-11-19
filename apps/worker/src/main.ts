import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import {
  createErrorReporter,
  createLogger,
  installProcessErrorHandlers,
  NestJsonLogger,
  scrubText,
} from '@guestit/observability/node';
import { WorkerModule } from './worker.module';

async function bootstrap(): Promise<void> {
  // JSON logs with a correlation id on every line (block B02); each job run
  // carries the correlation id of the change that enqueued it (block B07).
  const logger = createLogger({ service: 'worker', level: process.env.LOG_LEVEL });
  // Logs every report; with ERROR_MONITORING_DSN also sends it (block B26, DR-107 c). An invalid DSN stops start-up.
  installProcessErrorHandlers(
    createErrorReporter({ dsn: process.env.ERROR_MONITORING_DSN, logger, service: 'worker' }),
  );
  const app = await NestFactory.createApplicationContext(WorkerModule, {
    logger: new NestJsonLogger(logger),
    abortOnError: false,
  });
  app.enableShutdownHooks();
}

bootstrap().catch((error: unknown) => {
  const message = scrubText(error instanceof Error ? error.message : String(error));
  process.stderr.write(
    `${JSON.stringify({ time: new Date().toISOString(), level: 'fatal', service: 'worker', correlationId: 'startup', operation: 'process.start', outcome: 'error', msg: message })}\n`,
  );
  process.exit(1);
});
