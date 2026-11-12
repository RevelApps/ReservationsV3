import { describe, expect, it } from 'vitest';
import { ErrorEnvelope, HealthResponse, ReadinessResponse } from './index.ts';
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
});
