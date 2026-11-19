import { Writable } from 'node:stream';
import { firingLogAlerts, parseLogLines } from '@guestit/observability';
import { createErrorReporter, createLogger } from '@guestit/observability/node';
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { correlationMiddleware } from './correlation.middleware';

// Block B26 (register DR-109): the request and error-report alert rules fire
// on the lines the api's own middleware and error reporter write.

function capture() {
  const chunks: string[] = [];
  const logger = createLogger({
    service: 'api',
    level: 'info',
    destination: new Writable({
      write(chunk: Buffer, _encoding, done) {
        chunks.push(chunk.toString());
        done();
      },
    }),
  });
  return { logger, firing: () => firingLogAlerts(parseLogLines(chunks)) };
}

function app(logger: ReturnType<typeof createLogger>) {
  const server = express();
  server.use(correlationMiddleware(logger));
  server.get('/broken', (_req, res) => void res.status(500).json({}));
  server.get('/slow', (_req, res) => void setTimeout(() => res.json({}), 1_050));
  server.get('/fine', (_req, res) => void res.json({}));
  return server;
}

describe('alert rules on the api request log (block B26; DR-109)', () => {
  it('five server errors fire api-server-errors; four do not', async () => {
    const { logger, firing } = capture();
    const server = app(logger);
    for (let i = 0; i < 4; i += 1) await request(server).get('/broken').expect(500);
    await request(server).get('/fine').expect(200);
    expect(firing()).not.toContain('api-server-errors');
    await request(server).get('/broken').expect(500);
    expect(firing()).toContain('api-server-errors');
  });

  it('twenty requests above one second fire api-slow-requests', async () => {
    const { logger, firing } = capture();
    const server = app(logger);
    await Promise.all(Array.from({ length: 20 }, () => request(server).get('/slow').expect(200)));
    expect(firing()).toEqual(['api-slow-requests']);
  });

  it('ten unexpected errors through the error reporter fire error-reports', () => {
    const { logger, firing } = capture();
    const reporter = createErrorReporter({ dsn: undefined, logger });
    for (let i = 0; i < 9; i += 1) reporter.captureException(new Error('boom'), { operation: 'http GET /x' });
    expect(firing()).not.toContain('error-reports');
    reporter.captureException(new Error('boom'), { operation: 'http GET /x' });
    expect(firing()).toContain('error-reports');
  });
});
