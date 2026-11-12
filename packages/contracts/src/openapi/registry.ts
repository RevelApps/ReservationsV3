import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { HealthResponse, ReadinessResponse } from '../health/health.ts';

/**
 * Every route is registered here from its Zod schemas; the OpenAPI document
 * and the typed client are generated from this registry (decision T3).
 *
 * Schemas become components through Zod's own JSON Schema output, so the
 * schemas themselves never need `.openapi()` — application bundles import the
 * contracts without loading this generator.
 */
type JsonSchema = Record<string, unknown>;

function component(schema: z.ZodType): JsonSchema {
  const { $schema: _ignored, ...json } = z.toJSONSchema(schema, { target: 'draft-2020-12' }) as JsonSchema;
  return json;
}

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (name: string) => ({ 'application/json': { schema: ref(name) } });

export function buildRegistry(): OpenAPIRegistry {
  const registry = new OpenAPIRegistry();

  registry.registerComponent('schemas', 'HealthResponse', component(HealthResponse));
  registry.registerComponent('schemas', 'ReadinessResponse', component(ReadinessResponse));

  registry.registerPath({
    method: 'get',
    path: '/health',
    operationId: 'getHealth',
    tags: ['health'],
    summary: 'Liveness, application version and commit SHA',
    responses: {
      200: { description: 'The API process is alive', content: json('HealthResponse') },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/health/ready',
    operationId: 'getReadiness',
    tags: ['health'],
    summary: 'Readiness: the database is reachable',
    responses: {
      200: { description: 'All dependencies reachable', content: json('ReadinessResponse') },
      503: { description: 'At least one dependency unreachable', content: json('ReadinessResponse') },
    },
  });

  return registry;
}

export function buildOpenApiDocument(version: string): ReturnType<OpenApiGeneratorV31['generateDocument']> {
  const generator = new OpenApiGeneratorV31(buildRegistry().definitions);
  return generator.generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'Guestit Reservations API',
      version,
      description: 'Generated from the Zod schemas in packages/contracts. Do not edit by hand.',
    },
  });
}
