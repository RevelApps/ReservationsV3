import { HttpStatus } from '@nestjs/common';
import { ApiError } from '../../common/api-error';

/** Auth failures with stable codes (packages/contracts/src/auth/auth.ts AuthErrorCode). */
export const AuthErrors = {
  /** One answer for an unknown address, a wrong password, a locked, disabled or unverified account. */
  invalidCredentials: () =>
    new ApiError(HttpStatus.UNAUTHORIZED, 'auth', 'INVALID_CREDENTIALS', 'Email or password is incorrect.'),
  rateLimited: () =>
    new ApiError(HttpStatus.TOO_MANY_REQUESTS, 'rate_limit', 'RATE_LIMITED', 'Too many attempts. Try again later.'),
  tokenInvalid: () =>
    new ApiError(HttpStatus.BAD_REQUEST, 'validation', 'TOKEN_INVALID', 'This link is invalid, used or expired.'),
  passwordPolicy: (violations: string[]) =>
    new ApiError(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'validation',
      'PASSWORD_POLICY',
      'The new password does not meet the password rules.',
      violations.map((code) => ({ field: 'newPassword', code })),
    ),
  pinInvalid: () => new ApiError(HttpStatus.UNAUTHORIZED, 'auth', 'PIN_INVALID', 'The PIN is not correct.'),
  pinSwitchDisabled: () =>
    new ApiError(
      HttpStatus.FORBIDDEN,
      'auth',
      'PIN_SWITCH_DISABLED',
      'PIN switching is disabled on this device. Sign in with your password.',
    ),
};
