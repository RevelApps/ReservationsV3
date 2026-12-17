import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ApiError } from './api-error';
import { ZodBody } from './zod-body';

function details(schema: z.ZodType, body: unknown) {
  try {
    new ZodBody(schema).transform(body);
  } catch (error) {
    if (error instanceof ApiError) return error.details;
    throw error;
  }
  throw new Error('expected a validation error');
}

describe('ZodBody', () => {
  it('a refinement that names its own code reports that code', () => {
    const schema = z.strictObject({
      phone: z.string().refine((v) => v.startsWith('+316'), 'MARKETING_MOBILE_INVALID'),
    });
    expect(details(schema, { phone: '+319001234567' })).toEqual([{ field: 'phone', code: 'MARKETING_MOBILE_INVALID' }]);
  });

  it('a refinement with a sentence as message keeps Zod’s code', () => {
    const schema = z.strictObject({ name: z.string().refine((v) => v === v.trim(), 'no leading or trailing spaces') });
    expect(details(schema, { name: ' x' })).toEqual([{ field: 'name', code: 'custom' }]);
  });

  it('other issues keep Zod’s code', () => {
    const schema = z.strictObject({ count: z.int() });
    expect(details(schema, { count: 'x' })).toEqual([{ field: 'count', code: 'invalid_type' }]);
  });
});
