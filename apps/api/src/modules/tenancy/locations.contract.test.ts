import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type CreateLocationRequest, ErrorEnvelope, Location, LocationList } from '@guestit/contracts';
import type { Request } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../app.module';
import { configureApp } from '../../configure-app';
import type { TenantContext } from '../../database/tenant-context';
import { type Claim, IdempotencyStore } from '../idempotency/idempotency';
import { type AccessDecision, IdentityResolver, NoTrialStatus, PermissionChecker, TrialStatus } from './access';
import { LocationRepository, type UpdateOutcome } from './location.repository';

// Contract test (block B04): every response of the location routes — success
// and error — matches its Zod schema, and its status is one the OpenAPI
// document declares for that operation. No database: an in-memory repository.

const ORG = '0192f0a0-0000-7000-8000-00000000000a';
const OTHER_ORG = '0192f0a0-0000-7000-8000-00000000000b';
const LOC = '0192f0a0-0000-7000-8000-0000000000a1';

const stored: Location = {
  id: LOC,
  organisationId: ORG,
  name: 'De Haven',
  slug: 'haarlem',
  publicSlug: 'de-haven',
  timezone: 'Europe/Amsterdam',
  address: { line: null, postalCode: null, town: 'Haarlem', country: 'NL' },
  phone: null,
  email: null,
  defaultLanguage: 'nl',
  hidePhoneInGuestMessages: false,
  openingHours: [],
  vatNumber: null,
  cocNumber: null,
  externallyOwned: false,
  version: 1,
  createdAt: '2026-11-13T09:00:00.000Z',
  updatedAt: '2026-11-13T09:00:00.000Z',
  archivedAt: null,
};

class MemoryLocations {
  list(scope: TenantContext): Promise<Location[]> {
    return Promise.resolve(scope.organisationId === ORG ? [stored] : []);
  }
  find(scope: TenantContext, id: string): Promise<Location | undefined> {
    return Promise.resolve(scope.organisationId === ORG && id === LOC ? stored : undefined);
  }
  create(scope: TenantContext, fields: CreateLocationRequest): Promise<Location> {
    return Promise.resolve({
      ...stored,
      ...fields,
      id: '0192f0a0-0000-7000-8000-0000000000a2',
      organisationId: scope.organisationId,
      address: { line: null, postalCode: null, ...fields.address },
      phone: fields.phone ?? null,
      email: fields.email ?? null,
      defaultLanguage: fields.defaultLanguage ?? 'nl',
    });
  }
  update(scope: TenantContext, id: string, _fields: CreateLocationRequest, version: number): Promise<UpdateOutcome> {
    if (scope.organisationId !== ORG || id !== LOC) return Promise.resolve({ kind: 'not_found' });
    if (version !== stored.version) return Promise.resolve({ kind: 'stale' });
    return Promise.resolve({ kind: 'updated', location: { ...stored, version: 2 } });
  }
}

let app: INestApplication;
// The generated document (CI's contract-diff job keeps it equal to the Zod registry).
const doc = JSON.parse(readFileSync(require.resolve('@guestit/contracts/openapi.json'), 'utf8')) as {
  paths?: Record<string, unknown>;
};

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    // No database here: idempotency is stored and replayed in the integration suites (block B15).
    .overrideProvider(IdempotencyStore)
    .useValue({
      claim: (): Promise<Claim> => Promise.resolve({ kind: 'claimed' }),
      complete: () => Promise.resolve(),
      release: () => Promise.resolve(),
    })
    .overrideProvider(LocationRepository)
    .useValue(new MemoryLocations())
    .overrideProvider(IdentityResolver)
    .useValue({
      // A cookie-less test identity (no CSRF to forge), as test/support's resolver.
      resolve: (req: Request) =>
        Promise.resolve(req.header('x-user') ? { userId: req.header('x-user'), csrfExempt: true } : null),
    })
    // No database here: no organisation is in a read-only trial (block B28b).
    .overrideProvider(TrialStatus)
    .useValue(new NoTrialStatus())
    .overrideProvider(PermissionChecker)
    .useValue(
      // A subclass, so the port's default reach() applies (block B06).
      new (class extends PermissionChecker {
        decide(userId: string, permission: string, target: { organisationId: string }): Promise<AccessDecision> {
          return Promise.resolve(
            target.organisationId !== ORG
              ? 'out_of_scope'
              : userId === 'admin' || permission === 'location.read'
                ? 'granted'
                : 'forbidden',
          );
        }
      })(),
    )
    .compile();
  app = configureApp(moduleRef.createNestApplication());
  await app.init();
});

afterAll(async () => {
  await app?.close();
});

const body = {
  name: 'Tweede',
  slug: 'tweede',
  publicSlug: 'tweede-public',
  timezone: 'Europe/Amsterdam',
  address: { town: 'Leiden', country: 'NL' },
};

type Case = {
  name: string;
  method: 'get' | 'post' | 'put';
  path: string;
  openapiPath: string;
  user?: string;
  key?: boolean;
  send?: object;
  status: number;
  schema: { parse(value: unknown): unknown };
};

const base = `/orgs/${ORG}/locations`;
const one = `${base}/${LOC}`;
const cases: Case[] = [
  {
    name: 'list',
    method: 'get',
    path: base,
    openapiPath: '/orgs/{orgId}/locations',
    user: 'reader',
    status: 200,
    schema: LocationList,
  },
  {
    name: 'get',
    method: 'get',
    path: one,
    openapiPath: '/orgs/{orgId}/locations/{locationId}',
    user: 'reader',
    status: 200,
    schema: Location,
  },
  {
    name: 'create',
    method: 'post',
    path: base,
    openapiPath: '/orgs/{orgId}/locations',
    user: 'admin',
    key: true,
    send: body,
    status: 201,
    schema: Location,
  },
  {
    name: 'update',
    method: 'put',
    path: one,
    openapiPath: '/orgs/{orgId}/locations/{locationId}',
    user: 'admin',
    key: true,
    send: { ...body, version: 1 },
    status: 200,
    schema: Location,
  },
  {
    name: 'no user',
    method: 'get',
    path: base,
    openapiPath: '/orgs/{orgId}/locations',
    status: 401,
    schema: ErrorEnvelope,
  },
  {
    name: 'no permission',
    method: 'post',
    path: base,
    openapiPath: '/orgs/{orgId}/locations',
    user: 'reader',
    key: true,
    send: body,
    status: 403,
    schema: ErrorEnvelope,
  },
  {
    name: 'other organisation',
    method: 'get',
    path: `/orgs/${OTHER_ORG}/locations`,
    openapiPath: '/orgs/{orgId}/locations',
    user: 'admin',
    status: 404,
    schema: ErrorEnvelope,
  },
  {
    name: 'unknown location',
    method: 'get',
    path: `${base}/0192f0a0-0000-7000-8000-0000000000ff`,
    openapiPath: '/orgs/{orgId}/locations/{locationId}',
    user: 'admin',
    status: 404,
    schema: ErrorEnvelope,
  },
  {
    name: 'no key',
    method: 'post',
    path: base,
    openapiPath: '/orgs/{orgId}/locations',
    user: 'admin',
    send: body,
    status: 400,
    schema: ErrorEnvelope,
  },
  {
    name: 'invalid body',
    method: 'post',
    path: base,
    openapiPath: '/orgs/{orgId}/locations',
    user: 'admin',
    key: true,
    send: { ...body, slug: 'Bad Slug' },
    status: 422,
    schema: ErrorEnvelope,
  },
  {
    name: 'stale version',
    method: 'put',
    path: one,
    openapiPath: '/orgs/{orgId}/locations/{locationId}',
    user: 'admin',
    key: true,
    send: { ...body, version: 9 },
    status: 409,
    schema: ErrorEnvelope,
  },
];

describe('location routes match the contract (block B04)', () => {
  it.each(cases)('$name → $status', async (c) => {
    let req = request(app.getHttpServer())[c.method](c.path);
    if (c.user) req = req.set('x-user', c.user);
    if (c.key) req = req.set('Idempotency-Key', 'contract-key-1');
    const res = await (c.send ? req.send(c.send) : req);
    expect(res.status).toBe(c.status);
    c.schema.parse(res.body);
    const operation = (doc.paths?.[c.openapiPath] as Record<string, { responses: Record<string, unknown> }>)[c.method];
    expect(Object.keys(operation?.responses ?? {}), `${c.method} ${c.openapiPath}`).toContain(String(c.status));
    expect(res.headers['x-request-id']).toBeTruthy();
  });
});
