import { HttpStatus } from '@nestjs/common';
import type { ErrorEnvelope } from '@guestit/contracts';

type ErrorBody = ErrorEnvelope['error'];
export type ErrorType = ErrorBody['type'];
export type ErrorDetail = NonNullable<ErrorBody['details']>[number];
export type ErrorOption = NonNullable<ErrorBody['options']>[number];
export type ErrorOffer = NonNullable<ErrorBody['offers']>[number];
export type ErrorDuplicate = NonNullable<ErrorBody['duplicates']>[number];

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
    readonly options?: ErrorOption[],
    readonly offers?: ErrorOffer[],
    readonly duplicates?: ErrorDuplicate[],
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

  /** A local time that does not exist in the location's zone (ADR 0016). */
  static nonexistentLocalTime(field: string): ApiError {
    return new ApiError(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'validation',
      'nonexistent-local-time',
      'This local time does not exist on this date (the clocks move forward).',
      [{ field, code: 'nonexistent-local-time' }],
    );
  }

  /** A local time that occurs twice; the caller chooses with `occurrence` (ADR 0016). */
  static ambiguousLocalTime(field: string, options: ErrorOption[]): ApiError {
    return new ApiError(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'validation',
      'ambiguous-local-time',
      'This local time occurs twice on this date (the clocks move back); choose an occurrence.',
      [{ field, code: 'ambiguous-local-time' }],
      options,
    );
  }

  static conflict(code: string, message: string): ApiError {
    return new ApiError(HttpStatus.CONFLICT, 'conflict', code, message);
  }

  /** The same error with fresh bookable times attached (409 HOLD_EXPIRED on the public route; block B15). */
  withOffers(offers: ErrorOffer[]): ApiError {
    return new ApiError(this.status, this.type, this.code, this.message, this.details, this.options, offers);
  }

  /** A suspected duplicate organisation, with the matches (Guestit Admin console; block B27a; DR-79 a). */
  static possibleDuplicate(duplicates: ErrorDuplicate[]): ApiError {
    return new ApiError(
      HttpStatus.CONFLICT,
      'conflict',
      'ORGANISATION_POSSIBLE_DUPLICATE',
      'This looks like an existing organisation; check the matches or give a reason to create it anyway.',
      undefined,
      undefined,
      undefined,
      duplicates,
    );
  }

  /** A status change the reservation's current status does not allow (block B13); details name it. */
  static invalidTransition(field: string, code: string): ApiError {
    return new ApiError(
      HttpStatus.CONFLICT,
      'conflict',
      'INVALID_TRANSITION',
      "This status change is not possible from the reservation's current status.",
      [{ field, code }],
    );
  }

  /** Capacity disappeared between looking and writing; details name the rules (block B12). */
  static capacityChanged(details: ErrorDetail[]): ApiError {
    return new ApiError(
      HttpStatus.CONFLICT,
      'conflict',
      'CAPACITY_CHANGED',
      'The capacity is no longer available; look again for another time or table.',
      details,
    );
  }
}
