import { ApiError, NetworkError } from './client';

const KNOWN = new Set([
  'INVALID_CREDENTIALS',
  'RATE_LIMITED',
  'PASSWORD_POLICY',
  'TOKEN_INVALID',
  'PIN_INVALID',
  'PIN_SWITCH_DISABLED',
  'DEVICE_NOT_TRUSTED',
  'PASSWORD_SESSION_REQUIRED',
  'STEP_UP_REQUIRED',
  'CSRF_INVALID',
  'FORBIDDEN',
  'NOT_FOUND',
  'VALIDATION_FAILED',
  'SERVER_ERROR',
  // Block B28b: the trial has ended its grace period.
  'TRIAL_READ_ONLY',
  // FEAT-015: the staff screen's limits.
  'ROLE_NOT_GRANTABLE',
  'PERMISSION_NOT_GRANTABLE',
  'OWN_PERMISSIONS',
  // ZC item 1: a guest merge from before the late-cancellation update (a 409 with its own text).
  'MERGE_UNDO_LEGACY',
]);

/** The locale key of the message for an error (stable API codes → translated text). */
export function errorKey(error: unknown): string {
  if (error instanceof NetworkError) return 'errors.NETWORK';
  if (error instanceof ApiError) {
    if (error.code === 'CODE_INVALID') return 'auth.code.invalid';
    if (error.code === 'MERGE_UNDO_LEGACY') return 'errors.MERGE_UNDO_LEGACY';
    if (error.status === 409) return 'errors.CONFLICT';
    if (KNOWN.has(error.code)) return `errors.${error.code}`;
    if (error.status >= 500) return 'errors.SERVER_ERROR';
  }
  return 'errors.UNKNOWN';
}

/** Password-policy violations as locale keys (422 PASSWORD_POLICY details). */
export function passwordPolicyKeys(error: unknown): string[] {
  if (!(error instanceof ApiError) || error.code !== 'PASSWORD_POLICY') return [];
  return error.details.map((d) => `passwordPolicy.${d.code}`);
}

export const isCode = (error: unknown, code: string) => error instanceof ApiError && error.code === code;
