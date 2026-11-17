import { ArgumentsHost, Catch, HttpException, HttpStatus, type HttpServer } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { ErrorEnvelope } from '@guestit/contracts';
import type { Request, Response } from 'express';
import type { ErrorReporter } from '@guestit/observability/node';
import { ApiError, type ErrorType } from '../common/api-error';
import { loggablePath } from './correlation.middleware';

/**
 * The uniform error mapper (docs/api/API-CONTRACT.md § Common; block B04,
 * replacing block B02's Nest-style bodies). Every error answers with the
 * error envelope and the request's correlation id:
 * - ApiError → its status, type and code;
 * - Nest HTTP exceptions (unknown route, malformed JSON) → a mapped code;
 * - anything else → 500 `INTERNAL`, reported to the error reporter, with no
 *   detail of the cause in the body.
 */
@Catch()
export class ReportingExceptionFilter extends BaseExceptionFilter {
  constructor(
    private readonly reporter: ErrorReporter,
    applicationRef: HttpServer,
  ) {
    super(applicationRef);
  }

  override catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const correlationId = res.locals.correlationId as string | undefined;
    const send = (status: number, error: Omit<ErrorEnvelope['error'], 'correlationId'>) => {
      const body: ErrorEnvelope = { error: { ...error, ...(correlationId ? { correlationId } : {}) } };
      res.status(status).json(body);
    };

    if (exception instanceof ApiError) {
      send(exception.status, {
        type: exception.type,
        code: exception.code,
        message: exception.message,
        ...(exception.details ? { details: exception.details } : {}),
        ...(exception.options ? { options: exception.options } : {}),
        ...(exception.offers ? { offers: exception.offers } : {}),
        ...(exception.duplicates ? { duplicates: exception.duplicates } : {}),
      });
      return;
    }
    if (exception instanceof HttpException && exception.getStatus() < 500) {
      const status = exception.getStatus();
      send(status, httpExceptionBody(status));
      return;
    }
    this.reporter.captureException(exception, {
      correlationId,
      operation: `http ${req.method} ${loggablePath(req.path)}`,
    });
    send(HttpStatus.INTERNAL_SERVER_ERROR, { type: 'server', code: 'INTERNAL', message: 'Internal server error.' });
  }
}

function httpExceptionBody(status: number): { type: ErrorType; code: string; message: string } {
  switch (status) {
    case HttpStatus.NOT_FOUND:
      return { type: 'not_found', code: 'NOT_FOUND', message: 'Not found.' };
    case HttpStatus.UNAUTHORIZED:
      return { type: 'auth', code: 'UNAUTHENTICATED', message: 'Sign in to continue.' };
    case HttpStatus.FORBIDDEN:
      return { type: 'auth', code: 'FORBIDDEN', message: 'You do not have permission for this action.' };
    case HttpStatus.TOO_MANY_REQUESTS:
      return { type: 'rate_limit', code: 'RATE_LIMITED', message: 'Too many requests.' };
    case HttpStatus.PAYLOAD_TOO_LARGE:
      return { type: 'validation', code: 'PAYLOAD_TOO_LARGE', message: 'The request body is too large.' };
    default:
      return { type: 'validation', code: 'BAD_REQUEST', message: 'The request could not be read.' };
  }
}
