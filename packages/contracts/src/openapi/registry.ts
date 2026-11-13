import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { ErrorEnvelope } from '../common/error.ts';
import { IDEMPOTENCY_KEY_HEADER, IdempotencyKey } from '../common/idempotency.ts';
import { REQUEST_ID_HEADER, RequestId } from '../common/request-id.ts';
import { HealthResponse, ReadinessResponse } from '../health/health.ts';
import { CreateLocationRequest, Location, LocationList, UpdateLocationRequest } from '../tenancy/location.ts';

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
  registry.registerComponent('schemas', 'ErrorEnvelope', component(ErrorEnvelope));
  registry.registerComponent('schemas', 'Location', component(Location));
  registry.registerComponent('schemas', 'LocationList', component(LocationList));
  registry.registerComponent('schemas', 'CreateLocationRequest', component(CreateLocationRequest));
  registry.registerComponent('schemas', 'UpdateLocationRequest', component(UpdateLocationRequest));
  registry.registerComponent('parameters', 'IdempotencyKey', {
    name: IDEMPOTENCY_KEY_HEADER,
    in: 'header',
    required: true,
    description:
      'Required on every mutation (400 IDEMPOTENCY_KEY_REQUIRED without it). Replay of the first answer within ' +
      '24 hours arrives in block B15.',
    schema: component(IdempotencyKey),
  });
  registry.registerComponent('parameters', 'OrgId', {
    name: 'orgId',
    in: 'path',
    required: true,
    schema: { type: 'string', format: 'uuid' },
  });
  registry.registerComponent('parameters', 'LocationId', {
    name: 'locationId',
    in: 'path',
    required: true,
    schema: { type: 'string', format: 'uuid' },
  });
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

  // Locations (block B04). Out-of-scope ids answer 404, never 403.
  const err = (description: string) => withRequestId(description, 'ErrorEnvelope');
  const readErrors = {
    401: err('No authenticated user (UNAUTHENTICATED)'),
    403: err('In scope, but without the permission (FORBIDDEN)'),
    404: err('Organisation or location outside the caller’s scope, or unknown (NOT_FOUND)'),
  };
  const writeErrors = {
    ...readErrors,
    400: err('Idempotency-Key missing or malformed (IDEMPOTENCY_KEY_REQUIRED)'),
    409: err('LOCATION_SLUG_TAKEN, PUBLIC_SLUG_TAKEN or STALE_VERSION'),
    422: err('Body fails validation (VALIDATION_FAILED, with details)'),
  };
  const orgParam = { $ref: '#/components/parameters/OrgId' };
  const locationParam = { $ref: '#/components/parameters/LocationId' };
  const keyParam = { $ref: '#/components/parameters/IdempotencyKey' };
  const body = (name: string) => ({ required: true, content: json(name) });

  registry.registerPath({
    method: 'get',
    path: '/orgs/{orgId}/locations',
    operationId: 'listLocations',
    tags: ['locations'],
    summary: 'Locations of the organisation (permission location.read)',
    parameters: [orgParam] as never,
    responses: { 200: withRequestId('Locations in scope', 'LocationList'), ...readErrors },
  });
  registry.registerPath({
    method: 'post',
    path: '/orgs/{orgId}/locations',
    operationId: 'createLocation',
    tags: ['locations'],
    summary: 'Create a location (permission location.manage)',
    parameters: [orgParam, keyParam] as never,
    request: { body: body('CreateLocationRequest') as never },
    responses: { 201: withRequestId('Created', 'Location'), ...writeErrors },
  });
  registry.registerPath({
    method: 'get',
    path: '/orgs/{orgId}/locations/{locationId}',
    operationId: 'getLocation',
    tags: ['locations'],
    summary: 'One location (permission location.read)',
    parameters: [orgParam, locationParam] as never,
    responses: { 200: withRequestId('The location', 'Location'), ...readErrors },
  });
  registry.registerPath({
    method: 'put',
    path: '/orgs/{orgId}/locations/{locationId}',
    operationId: 'updateLocation',
    tags: ['locations'],
    summary: 'Replace a location’s editable fields (permission location.manage; version required)',
    parameters: [orgParam, locationParam, keyParam] as never,
    request: { body: body('UpdateLocationRequest') as never },
    responses: { 200: withRequestId('Updated', 'Location'), ...writeErrors },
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
