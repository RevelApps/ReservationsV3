import 'reflect-metadata';
import { Writable } from 'node:stream';
import { Controller, Get, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createLogger } from '@guestit/observability/node';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';
import { DatabaseProbe } from '../modules/health/database-probe';
import { Public } from '../modules/tenancy/access';
import { LOGGER } from './observability.module';

// Block B02 required test: a log scan on the health path finds no personal
// data, and every log line is JSON with a correlation id (acceptance 5).

const PERSONAL_DATA = {
  email: 'anna.devries@example.nl',
  phone: '0612345678',
  phoneIntl: '+31 6 1234 5678',
  // Deliberately low-entropy fakes, so the secret scanner does not mistake the fixtures for secrets.
  session: 'fake-session-aaaa',
  token: 'fake-token-aaaa',
  password: 'pw-aaaaaaaa',
};
const FORBIDDEN = [
  /anna\.devries/i,
  /example\.nl/,
  /0612345678/,
  /1234 5678/,
  /fake-session-aaaa/,
  /fake-token-aaaa/,
  /pw-aaaaaaaa/,
];

class FakeProbe extends DatabaseProbe {
  constructor(private readonly up: boolean) {
    super();
  }
  isReachable(): Promise<boolean> {
    if (!this.up) {
      // A driver error that carries personal data and a connection string.
      return Promise.reject(
        new Error(`connect failed for ${PERSONAL_DATA.email}: postgres://app:${PERSONAL_DATA.password}@db:5432/x`),
      );
    }
    return Promise.resolve(true);
  }
}

@Controller('test-failure')
@Public()
class FailingController {
  @Get()
  fail(): never {
    throw new Error(`unexpected failure while handling ${PERSONAL_DATA.email} / ${PERSONAL_DATA.phoneIntl}`);
  }
}

let app: INestApplication | undefined;

async function start(probe: DatabaseProbe) {
  const raw: string[] = [];
  const destination = new Writable({
    write(chunk: Buffer, _enc, done) {
      raw.push(...chunk.toString().split('\n').filter(Boolean));
      done();
    },
  });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule], controllers: [FailingController] })
    .overrideProvider(LOGGER)
    .useValue(createLogger({ service: 'api', level: 'trace', destination }))
    .overrideProvider(DatabaseProbe)
    .useValue(probe)
    .compile();
  app = configureApp(moduleRef.createNestApplication());
  await app.init();
  return { server: app.getHttpServer(), raw };
}

afterEach(async () => {
  await app?.close();
  app = undefined;
});

const hostile = (req: request.Test) =>
  req
    .set('Cookie', `session=${PERSONAL_DATA.session}`)
    .set('Authorization', `Bearer ${PERSONAL_DATA.token}`)
    .set('X-Guest-Email', PERSONAL_DATA.email)
    .set('X-Request-Id', `id ${PERSONAL_DATA.email}`);

function parseAll(raw: string[]) {
  return raw.map((line) => {
    const parsed = JSON.parse(line) as Record<string, unknown>;
    expect(typeof parsed.correlationId, line).toBe('string');
    expect(String(parsed.correlationId).length, line).toBeGreaterThan(0);
    expect(parsed.service, line).toBe('api');
    return parsed;
  });
}

describe('log scan on the health path (block B02)', () => {
  it('writes only JSON lines with a correlation id and no personal data', async () => {
    const { server, raw } = await start(new FakeProbe(true));
    const query = `?email=${encodeURIComponent(PERSONAL_DATA.email)}&phone=${PERSONAL_DATA.phone}`;
    const res = await hostile(request(server).get(`/health${query}`)).expect(200);
    await hostile(request(server).get(`/health/ready${query}`)).expect(200);

    expect(raw.length).toBeGreaterThan(0);
    const lines = parseAll(raw);
    const access = lines.filter((l) => l.operation === 'http.request');
    expect(access.map((l) => l.path)).toEqual(['/health', '/health/ready']);
    expect(access[0]?.correlationId).toBe(res.headers['x-request-id']);
    for (const pattern of FORBIDDEN) expect(raw.join('\n')).not.toMatch(pattern);
  });

  it('keeps personal data out of logs when readiness fails with a revealing driver error', async () => {
    const { server, raw } = await start(new FakeProbe(false));
    await hostile(request(server).get('/health/ready')).expect(500);
    parseAll(raw);
    for (const pattern of FORBIDDEN) expect(raw.join('\n')).not.toMatch(pattern);
  });

  it('reports an unexpected error with the request correlation id and a bare 500 body', async () => {
    const { server, raw } = await start(new FakeProbe(true));
    const res = await hostile(request(server).get('/test-failure')).expect(500);
    // The uniform error envelope (block B04): a stable code, the correlation id, nothing of the cause.
    expect(res.body).toEqual({
      error: {
        type: 'server',
        code: 'INTERNAL',
        message: 'Internal server error.',
        correlationId: res.headers['x-request-id'],
      },
    });
    expect(JSON.stringify(res.body)).not.toMatch(/unexpected failure|anna|example\.nl|1234/);
    const lines = parseAll(raw);
    const report = lines.find((l) => l.errorReport === true);
    expect(report).toMatchObject({ level: 'error', correlationId: res.headers['x-request-id'] });
    expect(report?.operation).toBe('http GET /test-failure');
    for (const pattern of FORBIDDEN) expect(raw.join('\n')).not.toMatch(pattern);
  });
});
