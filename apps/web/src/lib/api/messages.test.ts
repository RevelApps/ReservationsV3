import { describe, expect, it } from 'vitest';
import nl from '../i18n/locales/nl.json';
import { ApiError, NetworkError } from './client';
import { errorKey, passwordPolicyKeys } from './messages';

const exists = (key: string) =>
  typeof key.split('.').reduce<unknown>((o, p) => (o as Record<string, unknown> | undefined)?.[p], nl) === 'string';

describe('error messages', () => {
  it('maps API errors to locale keys that exist', () => {
    const cases: [unknown, string][] = [
      [new ApiError(401, 'INVALID_CREDENTIALS'), 'errors.INVALID_CREDENTIALS'],
      [new ApiError(429, 'RATE_LIMITED'), 'errors.RATE_LIMITED'],
      [new ApiError(409, 'VERSION_CONFLICT'), 'errors.CONFLICT'],
      [new ApiError(409, 'MERGE_UNDO_LEGACY'), 'errors.MERGE_UNDO_LEGACY'],
      [new ApiError(500, 'SERVER_ERROR'), 'errors.SERVER_ERROR'],
      [new ApiError(418, 'SOMETHING_NEW'), 'errors.UNKNOWN'],
      [new NetworkError(), 'errors.NETWORK'],
      [new Error('boom'), 'errors.UNKNOWN'],
    ];
    for (const [error, key] of cases) {
      expect(errorKey(error)).toBe(key);
      expect(exists(key), key).toBe(true);
    }
  });

  it('turns password-policy details into one message per rule', () => {
    const error = new ApiError(422, 'PASSWORD_POLICY', [
      { field: 'newPassword', code: 'too_short' },
      { field: 'newPassword', code: 'common' },
    ]);
    const keys = passwordPolicyKeys(error);
    expect(keys).toEqual(['passwordPolicy.too_short', 'passwordPolicy.common']);
    expect(keys.every(exists)).toBe(true);
    expect(passwordPolicyKeys(new ApiError(401, 'INVALID_CREDENTIALS'))).toEqual([]);
  });
});
