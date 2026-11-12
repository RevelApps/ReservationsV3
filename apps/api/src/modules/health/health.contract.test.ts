import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { HealthResponse, ReadinessResponse } from '@guestit/contracts';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { AppModule } from '../../app.module';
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
  app = moduleRef.createNestApplication();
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
