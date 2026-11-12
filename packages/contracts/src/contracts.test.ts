import { describe, expect, it } from 'vitest';
import { ErrorEnvelope, HealthResponse, ReadinessResponse, RequestId } from './index.ts';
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

  it('generates an OpenAPI 3.1 document with both health routes', () => {
    const doc = buildOpenApiDocument('0.0.0-test');
    expect(doc.openapi).toBe('3.1.0');
    expect(Object.keys(doc.paths ?? {}).sort()).toEqual(['/health', '/health/ready']);
    expect(doc.paths?.['/health/ready']?.get?.responses).toHaveProperty('503');
  });

  it('declares X-Request-Id on every response', () => {
    const doc = buildOpenApiDocument('0.0.0-test');
    const responses = Object.values(doc.paths ?? {}).flatMap((item) =>
      Object.values((item as { get: { responses: Record<string, { headers?: object }> } }).get.responses),
    );
    expect(responses.length).toBe(3);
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
});
