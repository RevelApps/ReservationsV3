import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  assertErrorMonitoringConfig,
  installProcessErrorHandlers,
  NestJsonLogger,
  scrubText,
  type ErrorReporter,
} from '@guestit/observability/node';
import { AppModule } from './app.module';
import { configureApp } from './configure-app';
import { apiLogger, ERROR_REPORTER } from './observability/observability.module';

async function bootstrap(): Promise<void> {
  // Configuration is checked and the JSON logger exists before Nest starts, so
  // even framework start-up messages are JSON lines.
  const logger = apiLogger();
  assertErrorMonitoringConfig(process.env.ERROR_MONITORING_DSN);
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: new NestJsonLogger(logger),
    abortOnError: false,
    // Block B35: the POS intake verifies its HMAC over the exact bytes received.
    rawBody: true,
  });
  configureApp(app);
  installProcessErrorHandlers(app.get<ErrorReporter>(ERROR_REPORTER));
  app.enableShutdownHooks();
  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
}

bootstrap().catch((error: unknown) => {
  // Start-up failed before the logger existed (for example an invalid
  // LOG_LEVEL or an unwired ERROR_MONITORING_DSN): still one JSON line.
  const message = scrubText(error instanceof Error ? error.message : String(error));
  process.stderr.write(
    `${JSON.stringify({ time: new Date().toISOString(), level: 'fatal', service: 'api', correlationId: 'startup', operation: 'process.start', outcome: 'error', msg: message })}\n`,
  );
  process.exit(1);
});
