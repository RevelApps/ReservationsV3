import type { INestApplication } from '@nestjs/common';
import type { Express } from 'express';
import { NestJsonLogger, type ErrorReporter, type Logger } from '@guestit/observability/node';
import { correlationMiddleware } from './observability/correlation.middleware';
import { ERROR_REPORTER, LOGGER } from './observability/observability.module';
import { ReportingExceptionFilter } from './observability/reporting-exception.filter';

/**
 * Application-wide HTTP setup, shared by main.ts and the tests so both run
 * the same pipeline: JSON logging, correlation ids, error reporting.
 */
export function configureApp(app: INestApplication): INestApplication {
  const logger = app.get<Logger>(LOGGER);
  const reporter = app.get<ErrorReporter>(ERROR_REPORTER);
  (app.getHttpAdapter().getInstance() as Express).disable('x-powered-by');
  app.useLogger(new NestJsonLogger(logger));
  app.use(correlationMiddleware(logger));
  app.useGlobalFilters(new ReportingExceptionFilter(reporter, app.getHttpAdapter()));
  return app;
}
