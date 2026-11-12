import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { HealthResponse, ReadinessResponse, RequestId } from '@guestit/contracts';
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
