import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ClientConfig, HealthResponse, ReadinessResponse, RequestId } from '@guestit/contracts';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { AppModule } from '../../app.module';
import { configureApp } from '../../configure-app';
import { DatabaseProbe } from './database-probe';

class FakeProbe extends DatabaseProbe {
  constructor(private readonly up: boolean) {
    super();
  }
  isReachable(): Promise<boolean> {
    return Promise.resolve(this.up);
  }
}

let app: INestApplication | undefined;

async function start(databaseUp: boolean): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DatabaseProbe)
    .useValue(new FakeProbe(databaseUp))
    .compile();
  app = configureApp(moduleRef.createNestApplication());
  await app.init();
  return app;
}

afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe('GET /health', () => {
  it('returns 200 with version and commit SHA, matching the contract', async () => {
    const res = await request((await start(true)).getHttpServer())
      .get('/health')
      .expect(200);
    const body = HealthResponse.parse(res.body);
    expect(body.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(body.commitSha.length).toBeGreaterThan(0);
  });

  it('answers even when the database is down (liveness only)', async () => {
    await request((await start(false)).getHttpServer())
      .get('/health')
      .expect(200);
  });
});

describe('GET /client-config (block B26; register DR-107 c)', () => {
  it('without ERROR_MONITORING_DSN error monitoring is off; no session is needed and nothing is cached', async () => {
    const saved = process.env.ERROR_MONITORING_DSN;
    try {
      const server = (await start(true)).getHttpServer();
      delete process.env.ERROR_MONITORING_DSN;
      const res = await request(server).get('/client-config').expect(200);
      expect(ClientConfig.parse(res.body)).toEqual({ errorMonitoring: null });
      expect(res.headers['cache-control']).toBe('no-store');
    } finally {
      if (saved === undefined) delete process.env.ERROR_MONITORING_DSN;
      else process.env.ERROR_MONITORING_DSN = saved;
    }
  });

  it('with a DSN the browser gets the DSN, the environment and the release — nothing else', async () => {
    const saved = { dsn: process.env.ERROR_MONITORING_DSN, sha: process.env.COMMIT_SHA };
    try {
      process.env.COMMIT_SHA = 'abc1234';
      const server = (await start(true)).getHttpServer();
      // Set after start-up, so the api's own reporter stays log-only in this test.
      process.env.ERROR_MONITORING_DSN = 'https://publickey@errors.example.eu/3';
      const res = await request(server).get('/client-config').expect(200);
      expect(ClientConfig.parse(res.body)).toEqual({
        errorMonitoring: {
          dsn: 'https://publickey@errors.example.eu/3',
          environment: process.env.NODE_ENV ?? null,
          release: 'abc1234',
        },
      });
    } finally {
      for (const [key, value] of [
        ['ERROR_MONITORING_DSN', saved.dsn],
        ['COMMIT_SHA', saved.sha],
      ] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
});

describe('GET /health/ready', () => {
  it('returns 200 ready when the database is reachable', async () => {
    const res = await request((await start(true)).getHttpServer())
      .get('/health/ready')
      .expect(200);
    expect(ReadinessResponse.parse(res.body)).toEqual({ status: 'ready', checks: { database: 'up' } });
  });

  it('returns 503 not_ready when the database is unreachable', async () => {
    const res = await request((await start(false)).getHttpServer())
      .get('/health/ready')
      .expect(503);
    expect(ReadinessResponse.parse(res.body)).toEqual({ status: 'not_ready', checks: { database: 'down' } });
  });
});

describe('X-Request-Id (block B02)', () => {
  it('is generated on every response, including 503 and 404', async () => {
    const server = (await start(false)).getHttpServer();
    for (const [path, status] of [
      ['/health', 200],
      ['/health/ready', 503],
      ['/does-not-exist', 404],
    ] as const) {
      const res = await request(server).get(path).expect(status);
      expect(RequestId.safeParse(res.headers['x-request-id']).success, path).toBe(true);
    }
  });

  it('echoes a valid incoming id and replaces an invalid one', async () => {
    const server = (await start(true)).getHttpServer();
    const kept = await request(server).get('/health').set('X-Request-Id', 'proxy-0f8fad5b-d9cb').expect(200);
    expect(kept.headers['x-request-id']).toBe('proxy-0f8fad5b-d9cb');
    const replaced = await request(server).get('/health').set('X-Request-Id', 'bad id <script>').expect(200);
    expect(replaced.headers['x-request-id']).not.toBe('bad id <script>');
    expect(RequestId.safeParse(replaced.headers['x-request-id']).success).toBe(true);
  });

  it('gives each request its own id', async () => {
    const server = (await start(true)).getHttpServer();
    const a = await request(server).get('/health');
    const b = await request(server).get('/health');
    expect(a.headers['x-request-id']).not.toBe(b.headers['x-request-id']);
  });
});
