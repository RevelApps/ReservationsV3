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
  // A configured ERROR_MONITORING_DSN without a vendor adapter stops start-up (register DR-08).
  installProcessErrorHandlers(createErrorReporter({ dsn: process.env.ERROR_MONITORING_DSN, logger }));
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
