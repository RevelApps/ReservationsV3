import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConsoleErrorReporter, installGlobalErrorHandlers } from './index';

afterEach(() => vi.restoreAllMocks());

describe('browser error reporting (block B02)', () => {
  it('writes one redacted JSON record without personal data', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    new ConsoleErrorReporter('public').captureException(new Error('booking failed for lisa@example.nl, 0612345678'), {
      operation: 'booking.submit',
      correlationId: 'req-0f8fad5b-d9cb',
    });
    expect(spy).toHaveBeenCalledTimes(1);
    const line = String(spy.mock.calls[0]?.[0]);
    const record = JSON.parse(line) as Record<string, unknown>;
    expect(record).toMatchObject({ errorReport: true, app: 'public', operation: 'booking.submit' });
    expect(record.correlationId).toBe('req-0f8fad5b-d9cb');
    expect(line).not.toMatch(/lisa@example\.nl|0612345678/);
  });

  it('reports uncaught errors and unhandled rejections, and can be removed', () => {
    const reporter = { captureException: vi.fn() };
    // A plain EventTarget stands in for window, so jsdom does not treat the
    // dispatched error as an uncaught error of the test run.
    const target = new EventTarget() as unknown as Window;
    const remove = installGlobalErrorHandlers(reporter, target);
    const error = new Error('render failed');
    target.dispatchEvent(new ErrorEvent('error', { error, message: error.message }));
    const rejection = new Event('unhandledrejection') as Event & { reason?: unknown };
    rejection.reason = 'network down';
    target.dispatchEvent(rejection);
    expect(reporter.captureException).toHaveBeenNthCalledWith(1, error, { operation: 'window.error' });
    expect(reporter.captureException).toHaveBeenNthCalledWith(2, 'network down', {
      operation: 'window.unhandledrejection',
    });
    remove();
    target.dispatchEvent(new ErrorEvent('error', { error }));
    expect(reporter.captureException).toHaveBeenCalledTimes(2);
  });
});
