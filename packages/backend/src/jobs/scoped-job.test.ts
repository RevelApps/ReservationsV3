import { describe, expect, it, vi } from 'vitest';
import { MissingJobScopeError, runScopedJob } from './scoped-job.ts';

// Block B04, acceptance 4: a background job without an explicit scope does not start.

const ORG = '0192f0a0-0000-7000-8000-00000000000a';
const LOC = '0192f0a0-0000-7000-8000-0000000000a1';

describe('runScopedJob (block B04)', () => {
  it.each([
    ['no data', undefined],
    ['no scope', { payload: { x: 1 } }],
    ['an empty scope', { scope: {}, payload: {} }],
    ['a malformed organisation id', { scope: { organisationId: 'org-a' }, payload: {} }],
    ['a malformed location id', { scope: { organisationId: ORG, locationId: 'x' }, payload: {} }],
    ['an unknown scope field', { scope: { organisationId: ORG, allTenants: true }, payload: {} }],
    ['a scope that is a string', { scope: ORG, payload: {} }],
  ])('refuses to start a job with %s', async (_label, data) => {
    const handler = vi.fn();
    await expect(runScopedJob('demo', data, handler)).rejects.toBeInstanceOf(MissingJobScopeError);
    expect(handler).not.toHaveBeenCalled();
  });

  it('starts a job with an organisation scope, and with a location scope', async () => {
    const handler = vi.fn(async (job: { scope: object; payload: unknown }) => job);
    await expect(runScopedJob('demo', { scope: { organisationId: ORG }, payload: 1 }, handler)).resolves.toEqual({
      scope: { organisationId: ORG },
      payload: 1,
    });
    await runScopedJob('demo', { scope: { organisationId: ORG, locationId: LOC }, payload: 2 }, handler);
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it('names the job, never its data, in the error', async () => {
    const error: Error = await runScopedJob('send-reminder', { payload: { email: 'anna@example.nl' } }, vi.fn()).then(
      () => new Error('the job started'),
      (e: unknown) => e as Error,
    );
    expect(error.message).toContain('send-reminder');
    expect(error.message).not.toContain('anna@example.nl');
  });
});
