import { ArgumentsHost, Catch, HttpException, HttpStatus, type HttpServer } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { Request, Response } from 'express';
import type { ErrorReporter } from '@guestit/observability/node';

/**
 * Sends every unexpected error (not an HttpException below 500) to the error
 * reporter with the request's correlation id. HTTP exceptions keep Nest's
 * handling; the uniform error mapper of API-CONTRACT.md replaces both later
 * (block B04). The 500 body never contains error details.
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
    if (exception instanceof HttpException && exception.getStatus() < 500) {
      super.catch(exception, host);
      return;
    }
    const http = host.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    this.reporter.captureException(exception, {
      correlationId: res.locals.correlationId as string | undefined,
      operation: `http ${req.method} ${req.path}`,
    });
    if (exception instanceof HttpException) {
      super.catch(exception, host);
      return;
    }
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({ statusCode: 500, message: 'Internal server error' });
  }
}
