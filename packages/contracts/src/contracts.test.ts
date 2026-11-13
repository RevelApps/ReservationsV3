import { describe, expect, it } from 'vitest';
import {
  CreateLocationRequest,
  ErrorEnvelope,
  HealthResponse,
  IanaTimeZone,
  IdempotencyKey,
  JobScope,
  ReadinessResponse,
  RequestId,
  UpdateLocationRequest,
} from './index.ts';
import { buildOpenApiDocument } from './openapi/registry.ts';

describe('contracts smoke', () => {
  it('accepts a valid health response and rejects an empty commit SHA', () => {
    expect(HealthResponse.safeParse({ status: 'ok', version: '0.1.0', commitSha: 'abc1234' }).success).toBe(true);
    expect(HealthResponse.safeParse({ status: 'ok', version: '0.1.0', commitSha: '' }).success).toBe(false);
  });

  it('only knows the documented readiness states', () => {
    expect(ReadinessResponse.safeParse({ status: 'ready', checks: { database: 'up' } }).success).toBe(true);
    expect(ReadinessResponse.safeParse({ status: 'degraded', checks: { database: 'up' } }).success).toBe(false);
  });

  it('enforces the error envelope types from API-CONTRACT.md', () => {
    const ok = { error: { type: 'conflict', code: 'CAPACITY_CHANGED', message: 'x' } };
    expect(ErrorEnvelope.safeParse(ok).success).toBe(true);
    expect(ErrorEnvelope.safeParse({ error: { ...ok.error, type: 'teapot' } }).success).toBe(false);
  });

  it('generates an OpenAPI 3.1 document with the health and location routes', () => {
    const doc = buildOpenApiDocument('0.0.0-test');
    expect(doc.openapi).toBe('3.1.0');
    expect(Object.keys(doc.paths ?? {}).sort()).toEqual([
      '/health',
      '/health/ready',
      '/orgs/{orgId}/locations',
      '/orgs/{orgId}/locations/{locationId}',
    ]);
    expect(doc.paths?.['/health/ready']?.get?.responses).toHaveProperty('503');
  });

  it('declares X-Request-Id on every response of every operation', () => {
    const doc = buildOpenApiDocument('0.0.0-test');
    type Operation = { responses: Record<string, { headers?: object }> };
    const responses = Object.values(doc.paths ?? {}).flatMap((item) =>
      Object.values(item as Record<string, Operation>).flatMap((operation) => Object.values(operation.responses)),
    );
    expect(responses.length).toBe(3 + 4 + 7 + 4 + 7);
    for (const response of responses) expect(response.headers).toHaveProperty('X-Request-Id');
    expect(doc.components?.headers).toHaveProperty('RequestId');
  });

  it('accepts safe request ids and rejects unsafe ones', () => {
    for (const id of ['0f8fad5b-d9cb-469f-a165-70867728950e', '01J9ZQ4X7C8V5N2M3K4J5H6G7F', 'trace.abc:123_x']) {
      expect(RequestId.safeParse(id).success, id).toBe(true);
    }
    for (const id of [
      '',
      'short',
      'a'.repeat(129),
      'has space here',
      'line\nbreak-injected',
      '<script>alert</script>',
    ]) {
      expect(RequestId.safeParse(id).success, id).toBe(false);
    }
  });

  it('requires an Idempotency-Key on every mutation and declares 404 on every scoped operation (block B04)', () => {
    const doc = buildOpenApiDocument('0.0.0-test');
    for (const [path, item] of Object.entries(doc.paths ?? {})) {
      for (const [method, operation] of Object.entries(item as Record<string, Record<string, unknown>>)) {
        const params = JSON.stringify(operation.parameters ?? []);
        const responses = operation.responses as Record<string, unknown>;
        if (method !== 'get') expect(params, `${method} ${path}`).toContain('IdempotencyKey');
        else expect(params, `${method} ${path}`).not.toContain('IdempotencyKey');
        if (path.startsWith('/orgs/')) {
          expect(Object.keys(responses), `${method} ${path}`).toEqual(expect.arrayContaining(['401', '403', '404']));
        }
      }
    }
  });

  it('location bodies refuse fields the client may not set (block B04)', () => {
    const body = {
      name: 'De Haven',
      slug: 'haarlem',
      publicSlug: 'de-haven',
      timezone: 'Europe/Amsterdam',
      address: { town: 'Haarlem', country: 'NL' },
    };
    expect(CreateLocationRequest.safeParse(body).success).toBe(true);
    for (const extra of [{ organisationId: 'x' }, { id: 'x' }, { version: 2 }]) {
      expect(CreateLocationRequest.safeParse({ ...body, ...extra }).success, JSON.stringify(extra)).toBe(false);
    }
    expect(UpdateLocationRequest.safeParse(body).success).toBe(false);
    expect(UpdateLocationRequest.safeParse({ ...body, version: 1 }).success).toBe(true);
  });

  it('knows IANA zones, idempotency keys and job scopes (block B04)', () => {
    for (const zone of ['Europe/Amsterdam', 'UTC', 'America/Argentina/Buenos_Aires']) {
      expect(IanaTimeZone.safeParse(zone).success, zone).toBe(true);
    }
    for (const zone of ['Mars/Base', 'CET', '+01:00', '', 'Europe/Amsterdam ']) {
      expect(IanaTimeZone.safeParse(zone).success, zone).toBe(false);
    }
    expect(IdempotencyKey.safeParse('order-1234').success).toBe(true);
    expect(IdempotencyKey.safeParse('short').success).toBe(false);
    expect(JobScope.safeParse({ organisationId: '0192f0a0-0000-7000-8000-00000000000a' }).success).toBe(true);
    expect(JobScope.safeParse({}).success).toBe(false);
    expect(JobScope.safeParse({ organisationId: '0192f0a0-0000-7000-8000-00000000000a', all: true }).success).toBe(
      false,
    );
  });
});
