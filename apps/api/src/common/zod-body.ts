import { Injectable, type PipeTransform } from '@nestjs/common';
import type { z } from 'zod';
import { ApiError } from './api-error';

/** Validates a request body against its contract schema; failures answer 422 with details. */
@Injectable()
export class ZodBody<S extends z.ZodType> implements PipeTransform<unknown, z.infer<S>> {
  constructor(private readonly schema: S) {}

  transform(value: unknown): z.infer<S> {
    const result = this.schema.safeParse(value ?? {});
    if (result.success) return result.data;
    throw ApiError.validation(
      result.error.issues.map((issue) => ({
        field: issue.path.length > 0 ? issue.path.join('.') : (unrecognisedKey(issue) ?? '(body)'),
        code: issueCode(issue),
      })),
    );
  }
}

/**
 * A refinement that names its own error code as its message (`MARKETING_MOBILE_INVALID`) reports that code,
 * so the screen can explain it; every other issue keeps Zod's code. A code is at least two upper-case words joined by
 * single underscores, so a short shouted word (`OK`) or a malformed name stays prose.
 */
function issueCode(issue: z.core.$ZodIssue): string {
  return issue.code === 'custom' && /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$/.test(issue.message) ? issue.message : issue.code;
}

function unrecognisedKey(issue: z.core.$ZodIssue): string | undefined {
  return issue.code === 'unrecognized_keys' ? issue.keys.join(',') : undefined;
}
