import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { REQUEST_ID_HEADER, RequestId } from '../common/request-id.ts';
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
// Every response carries the correlation id (block B02).
const withRequestId = (description: string, name: string) => ({
  description,
  headers: { [REQUEST_ID_HEADER]: { $ref: '#/components/headers/RequestId' } },
  content: json(name),
});

export function buildRegistry(): OpenAPIRegistry {
  const registry = new OpenAPIRegistry();

  registry.registerComponent('schemas', 'HealthResponse', component(HealthResponse));
  registry.registerComponent('schemas', 'ReadinessResponse', component(ReadinessResponse));
  registry.registerComponent('headers', 'RequestId', {
    description:
      'Correlation id of the request. Echoed when the client sent a valid X-Request-Id, otherwise generated. ' +
      'The same value appears as correlationId in logs and error responses.',
    required: true,
    schema: component(RequestId),
  });

  registry.registerPath({
    method: 'get',
    path: '/health',
    operationId: 'getHealth',
    tags: ['health'],
    summary: 'Liveness, application version and commit SHA',
    responses: {
      200: withRequestId('The API process is alive', 'HealthResponse'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/health/ready',
    operationId: 'getReadiness',
    tags: ['health'],
    summary: 'Readiness: the database is reachable',
    responses: {
      200: withRequestId('All dependencies reachable', 'ReadinessResponse'),
      503: withRequestId('At least one dependency unreachable', 'ReadinessResponse'),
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
