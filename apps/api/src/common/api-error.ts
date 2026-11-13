import { HttpStatus } from '@nestjs/common';
import type { ErrorEnvelope } from '@guestit/contracts';

type ErrorBody = ErrorEnvelope['error'];
export type ErrorType = ErrorBody['type'];
export type ErrorDetail = NonNullable<ErrorBody['details']>[number];

/**
 * A failure with a stable code (docs/api/API-CONTRACT.md § Common, uniform
 * error structure). The exception filter turns it into the error envelope.
 * Messages are English and never carry personal data; clients translate by code.
 */
export class ApiError extends Error {
  constructor(
    readonly status: HttpStatus,
    readonly type: ErrorType,
    readonly code: string,
    message: string,
    readonly details?: ErrorDetail[],
  ) {
    super(message);
    this.name = 'ApiError';
  }

  static unauthenticated(): ApiError {
    return new ApiError(HttpStatus.UNAUTHORIZED, 'auth', 'UNAUTHENTICATED', 'Sign in to continue.');
  }

  static forbidden(): ApiError {
    return new ApiError(HttpStatus.FORBIDDEN, 'auth', 'FORBIDDEN', 'You do not have permission for this action.');
  }

  /** Unknown, or outside the caller's scope: the answer is the same (no existence leak). */
  static notFound(): ApiError {
    return new ApiError(HttpStatus.NOT_FOUND, 'not_found', 'NOT_FOUND', 'Not found.');
  }

  static validation(details: ErrorDetail[]): ApiError {
    return new ApiError(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'validation',
      'VALIDATION_FAILED',
      'The request is not valid.',
      details,
    );
  }

  static conflict(code: string, message: string): ApiError {
    return new ApiError(HttpStatus.CONFLICT, 'conflict', code, message);
  }
}
