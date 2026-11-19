import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import {
  createErrorReporter,
  createLogger,
  installProcessErrorHandlers,
  InvalidErrorMonitoringDsnError,
  NestJsonLogger,
  resolveLogLevel,
  runWithCorrelationId,
} from './node.ts';

function memoryLogger(level = 'trace') {
  const lines: Record<string, unknown>[] = [];
  const raw: string[] = [];
  const destination = new Writable({
    write(chunk: Buffer, _enc, done) {
      for (const line of chunk.toString().split('\n').filter(Boolean)) {
        raw.push(line);
        lines.push(JSON.parse(line) as Record<string, unknown>);
      }
      done();
    },
  });
  const logger = createLogger({ service: 'test', level, destination, processCorrelationId: 'process-boot-id' });
  return { logger, lines, raw };
}

describe('JSON logger (acceptance B02-5)', () => {
  it('writes one JSON object per line with level, service, time and correlation id', () => {
    const { logger, lines } = memoryLogger();
    logger.info('started', { operation: 'process.start', outcome: 'ok', durationMs: 12 });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      level: 'info',
      service: 'test',
      correlationId: 'process-boot-id',
      msg: 'started',
      operation: 'process.start',
      outcome: 'ok',
      durationMs: 12,
    });
    expect(typeof lines[0]?.time).toBe('string');
  });

  it('uses the request correlation id inside a request context', async () => {
    const { logger, lines } = memoryLogger();
    await runWithCorrelationId('request-1234', async () => {
      await Promise.resolve();
      logger.info('inside');
    });
    logger.info('outside');
    expect(lines.map((l) => l.correlationId)).toEqual(['request-1234', 'process-boot-id']);
  });

  it('redacts fields and message text before writing', () => {
    const { logger, raw } = memoryLogger();
    logger.warn('reset requested by piet@example.nl', {
      email: 'piet@example.nl',
      headers: { cookie: 'sid=fake-session-aaaa', authorization: 'Bearer fake-token-aaaa' },
      note: 'call 06 12345678',
    });
    const line = raw.join('\n');
    expect(line).not.toMatch(/piet@example\.nl|fake-session-aaaa|fake-token-aaaa|12345678/);
  });

  it('respects LOG_LEVEL and rejects an unknown level', () => {
    const { logger, lines } = memoryLogger('warn');
    logger.info('hidden');
    logger.warn('shown');
    expect(lines.map((l) => l.msg)).toEqual(['shown']);
    expect(resolveLogLevel(undefined)).toBe('info');
    expect(() => resolveLogLevel('loud')).toThrow(/LOG_LEVEL/);
  });

  it('turns Nest framework messages into JSON lines with their context', () => {
    const { logger, lines } = memoryLogger();
    const nest = new NestJsonLogger(logger);
    nest.log('Nest application successfully started', 'NestApplication');
    nest.error('boom', 'Error: boom\n    at x (y.ts:1:1)', 'ExceptionsHandler');
    expect(lines[0]).toMatchObject({ level: 'info', context: 'NestApplication', correlationId: 'process-boot-id' });
    expect(lines[1]).toMatchObject({ level: 'error', context: 'ExceptionsHandler', msg: 'boom' });
    expect(String(lines[1]?.stack)).toContain('at x');
  });
});

describe('error reporter', () => {
  it('logs a redacted error record with the correlation id', () => {
    const { logger, lines } = memoryLogger();
    createErrorReporter({ dsn: undefined, logger }).captureException(new Error('db down for ann@example.nl'), {
      operation: 'http GET /health/ready',
      correlationId: 'request-5678',
    });
    expect(lines[0]).toMatchObject({
      level: 'error',
      operation: 'http GET /health/ready',
      correlationId: 'request-5678',
      errorReport: true,
      msg: 'db down for [email]',
    });
  });

  it('refuses to start with a DSN that is not one (block B26, DR-107 c)', () => {
    const { logger } = memoryLogger();
    expect(() => createErrorReporter({ dsn: 'errors.example.eu', logger })).toThrow(InvalidErrorMonitoringDsnError);
  });

  it('with a DSN it still logs, and sends one scrubbed event with service, operation and correlation id', async () => {
    const { logger, lines } = memoryLogger();
    const sent: unknown[] = [];
    const transport = () => ({
      send: (envelope: unknown) => {
        sent.push(envelope);
        return Promise.resolve({});
      },
      flush: () => Promise.resolve(true),
    });
    const reporter = createErrorReporter({
      dsn: 'https://publickey@errors.example.eu/7',
      logger,
      service: 'worker',
      environment: 'staging',
      release: 'abc123',
      transport,
    });
    expect(lines.some((line) => line.operation === 'monitoring.start')).toBe(true);
    runWithCorrelationId('job-42', () =>
      reporter.captureException(new Error('send to ann@example.nl failed'), { operation: 'job notification.send' }),
    );
    expect(await reporter.flush!(1_000)).toBe(true);
    expect(lines.find((line) => line.errorReport)).toMatchObject({ msg: 'send to [email] failed' });
    type Item = [unknown, Record<string, unknown> & { exception?: { values: { value: string }[] } }];
    const items = (sent as [unknown, Item[]][]).flatMap(([, entries]) => entries);
    const event = items.map(([, payload]) => payload).find((payload) => payload?.exception);
    expect(event).toBeDefined();
    expect(event!.exception!.values[0]!.value).toBe('send to [email] failed');
    expect(event!.tags).toMatchObject({
      service: 'worker',
      operation: 'job notification.send',
      correlationId: 'job-42',
    });
    expect(event!.environment).toBe('staging');
    expect(event!.release).toBe('abc123');
    expect(event).not.toHaveProperty('request');
    expect(event).not.toHaveProperty('user');
    expect(event).not.toHaveProperty('server_name');
    expect(JSON.stringify(sent)).not.toContain('ann@example.nl');
  });

  it('an uncaught exception waits for the report to leave, then ends the process', async () => {
    const before = {
      exception: new Set(process.listeners('uncaughtException')),
      rejection: new Set(process.listeners('unhandledRejection')),
    };
    const order: string[] = [];
    const reporter = {
      captureException: () => {
        order.push('captured');
      },
      flush: async () => {
        order.push('flushed');
        return true;
      },
    };
    const exited = new Promise<number>((resolve) =>
      installProcessErrorHandlers(reporter, (code) => {
        order.push('exit');
        resolve(code);
      }),
    );
    const added = process.listeners('uncaughtException').filter((listener) => !before.exception.has(listener));
    try {
      for (const listener of added) (listener as (error: Error) => void)(new Error('boom'));
      expect(await exited).toBe(1);
      expect(order).toEqual(['captured', 'flushed', 'exit']);
    } finally {
      for (const listener of added) process.removeListener('uncaughtException', listener);
      for (const listener of process.listeners('unhandledRejection')) {
        if (!before.rejection.has(listener)) process.removeListener('unhandledRejection', listener);
      }
    }
  });
});
