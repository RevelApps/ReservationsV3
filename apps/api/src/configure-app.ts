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
  const express = app.getHttpAdapter().getInstance() as Express;
  express.disable('x-powered-by');
  // Behind a load balancer the client IP (rate limits per IP, block B05) comes
  // from X-Forwarded-For only when TRUST_PROXY names the trusted hops.
  const trustProxy = trustProxySetting(process.env.TRUST_PROXY);
  if (trustProxy !== undefined) express.set('trust proxy', trustProxy);
  app.useLogger(new NestJsonLogger(logger));
  app.use(correlationMiddleware(logger));
  app.useGlobalFilters(new ReportingExceptionFilter(reporter, app.getHttpAdapter()));
  return app;
}

/** TRUST_PROXY: unset = no proxy; a number = hops; otherwise Express's list form ("loopback", CIDRs). */
export function trustProxySetting(value: string | undefined): number | string | undefined {
  if (value === undefined || value.trim() === '') return undefined;
  return /^\d+$/.test(value.trim()) ? Number(value.trim()) : value.trim();
}
