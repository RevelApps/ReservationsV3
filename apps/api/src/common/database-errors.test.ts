import { describe, expect, it } from 'vitest';
import { ApiError } from './api-error';
import { mapDatabaseError } from './database-errors';

// Constraint violations become stable API errors; anything else stays an error (block B04).

const thrown = (error: unknown) => {
  try {
    mapDatabaseError(error);
  } catch (mapped) {
    return mapped;
  }
  throw new Error('mapDatabaseError returned');
};

describe('mapDatabaseError (block B04)', () => {
  it.each([
    ['location_public_slug_key', 'PUBLIC_SLUG_TAKEN'],
    ['location_organisation_id_slug_key', 'LOCATION_SLUG_TAKEN'],
    ['organisation_slug_key', 'ORGANISATION_SLUG_TAKEN'],
  ])('maps unique violation %s to 409 %s', (constraint, code) => {
    expect(thrown({ code: '23505', constraint })).toMatchObject({ status: 409, type: 'conflict', code });
  });

  it('maps the time-zone check to a validation error on the field', () => {
    expect(thrown({ code: '23514', constraint: 'location_timezone_check' })).toMatchObject({
      status: 422,
      details: [{ field: 'timezone', code: 'invalid' }],
    });
  });

  it('rethrows anything it does not know, unchanged', () => {
    for (const error of [
      { code: '23505', constraint: 'some_other_key' },
      { code: '42501' },
      new Error('connection lost'),
      undefined,
    ]) {
      const result = thrown(error);
      expect(result).toBe(error);
      expect(result).not.toBeInstanceOf(ApiError);
    }
  });
});
