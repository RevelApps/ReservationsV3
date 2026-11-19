import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ConsoleErrorReporter,
  installGlobalErrorHandlers,
  MonitoringErrorReporter,
  type MonitoringScope,
  startErrorMonitoring,
} from './index';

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

function fakeScope() {
  const sent: { error: unknown; tags: Record<string, string> }[] = [];
  const make = (tags: Record<string, string>): MonitoringScope => ({
    clone: () => make({ ...tags }),
    setTag: (key, value) => {
      tags[key] = value;
    },
    captureException: (error) => {
      sent.push({ error, tags: { ...tags } });
      return 'event-id';
    },
  });
  return { scope: make({}), sent };
}

const answer = (body: unknown, ok = true) =>
  vi.fn(() => Promise.resolve({ ok, json: () => Promise.resolve(body) } as Response));

describe('browser error monitoring (block B26; register DR-107 c)', () => {
  it('reports made before the configuration arrived are sent on enable, tagged with app and operation', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const reporter = new MonitoringErrorReporter('staff');
    reporter.captureException(new Error('early'), { operation: 'window.error' });
    const { scope, sent } = fakeScope();
    reporter.enable(scope);
    reporter.captureException(new Error('later'), { operation: 'booking.submit', correlationId: 'req-1' });
    expect(sent.map((entry) => (entry.error as Error).message)).toEqual(['early', 'later']);
    expect(sent[0]!.tags).toEqual({ app: 'staff', operation: 'window.error' });
    expect(sent[1]!.tags).toEqual({ app: 'staff', operation: 'booking.submit', correlationId: 'req-1' });
    // Every report is still written to the console as well.
    expect(console.error).toHaveBeenCalledTimes(2);
  });

  it('off: nothing is kept and nothing is sent; the console record stays', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const reporter = new MonitoringErrorReporter('public');
    const enable = vi.spyOn(reporter, 'enable');
    reporter.captureException(new Error('early'));
    expect(await startErrorMonitoring(reporter, answer({ errorMonitoring: null }))).toBe(false);
    expect(enable).not.toHaveBeenCalled();
    reporter.captureException(new Error('later'));
    expect(console.error).toHaveBeenCalledTimes(2);
  });

  it('a failing or malformed configuration answer leaves monitoring off', async () => {
    for (const fetcher of [
      answer({}, false),
      answer({ errorMonitoring: { dsn: 42 } }),
      vi.fn(() => Promise.reject(new Error('offline'))),
    ]) {
      const reporter = new MonitoringErrorReporter('staff');
      expect(await startErrorMonitoring(reporter, fetcher as unknown as typeof fetch)).toBe(false);
    }
  });

  it('on: the SDK is loaded and the reporter enabled with a scope of its own', async () => {
    const reporter = new MonitoringErrorReporter('staff');
    const enable = vi.spyOn(reporter, 'enable');
    const fetcher = answer({
      errorMonitoring: { dsn: 'https://publickey@errors.example.eu/5', environment: 'staging', release: 'abc' },
    });
    expect(await startErrorMonitoring(reporter, fetcher as unknown as typeof fetch)).toBe(true);
    expect(fetcher).toHaveBeenCalledWith('/api/client-config', { credentials: 'same-origin' });
    expect(enable).toHaveBeenCalledTimes(1);
    // Reports leave through the api's relay, never straight to the vendor (DR-108 c).
    const scope = enable.mock.calls[0]![0] as unknown as { getClient(): { getOptions(): { tunnel?: string } } };
    expect(scope.getClient().getOptions().tunnel).toBe('/api/monitoring/envelope');
  });
});
