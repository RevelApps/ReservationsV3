import 'reflect-metadata';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../common/api-error';
import {
  ACCESS_RULE,
  type AccessDecision,
  type AccessRule,
  DenyAllPermissionChecker,
  type IdentityResolver,
  NoSessionIdentityResolver,
  type PermissionChecker,
} from './access';
import { AccessGuard } from './access.guard';
import { requestContextOf } from './request-context';

// The order of the AccessGuard (block B04): rule → identity → ids → scope and
// permission → Idempotency-Key → request context. Each step fails closed.

const ORG = '0192f0a0-0000-7000-8000-00000000000a';
const LOC = '0192f0a0-0000-7000-8000-0000000000a1';

function handlerWith(rule: AccessRule | undefined) {
  const handler = () => undefined;
  if (rule) Reflect.defineMetadata(ACCESS_RULE, rule, handler);
  return handler;
}

function contextFor(
  request: { method?: string; params?: Record<string, string>; headers?: Record<string, string> },
  rule: AccessRule | undefined,
) {
  const headers = Object.fromEntries(Object.entries(request.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const req = {
    method: request.method ?? 'GET',
    params: request.params ?? {},
    header: (name: string) => headers[name.toLowerCase()],
  };
  class Controller {}
  const ctx = {
    getHandler: () => handlerWith(rule),
    getClass: () => Controller,
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
  return { ctx, req };
}

const user = (userId: string | null): IdentityResolver => ({
  resolve: () => Promise.resolve(userId ? { userId } : null),
});
const decides = (decision: AccessDecision) =>
  ({ decide: vi.fn(() => Promise.resolve(decision)) }) as PermissionChecker & {
    decide: ReturnType<typeof vi.fn>;
  };
const guard = (identities: IdentityResolver, permissions: PermissionChecker) =>
  new AccessGuard(new Reflector(), identities, permissions);

const READ: AccessRule = { kind: 'permission', permission: 'location.read' };
const MANAGE: AccessRule = { kind: 'permission', permission: 'location.manage' };

async function failure(promise: Promise<unknown>): Promise<ApiError | Error> {
  try {
    await promise;
  } catch (error) {
    return error as Error;
  }
  throw new Error('expected the guard to refuse');
}

describe('AccessGuard (block B04)', () => {
  it('refuses a route without an access rule (never open by default)', async () => {
    const { ctx } = contextFor({}, undefined);
    const error = await failure(guard(user('u'), decides('granted')).canActivate(ctx));
    expect(error).not.toBeInstanceOf(ApiError);
    expect(error.message).toMatch(/declares no access rule/);
  });

  it('lets public routes through without asking for identity', async () => {
    const identities = { resolve: vi.fn() };
    const { ctx } = contextFor({}, { kind: 'public' });
    await expect(guard(identities, decides('granted')).canActivate(ctx)).resolves.toBe(true);
    expect(identities.resolve).not.toHaveBeenCalled();
  });

  it('401 without identity, before any scope or permission check', async () => {
    const permissions = decides('granted');
    const { ctx } = contextFor({ params: { orgId: 'not-even-a-uuid' } }, READ);
    expect(await failure(guard(user(null), permissions).canActivate(ctx))).toMatchObject({ status: 401 });
    expect(permissions.decide).not.toHaveBeenCalled();
  });

  it('404 for a missing or malformed scope id, without asking the permission checker', async () => {
    const cases: Record<string, string>[] = [{}, { orgId: 'abc' }, { orgId: ORG, locationId: '1' }];
    for (const params of cases) {
      const permissions = decides('granted');
      const { ctx } = contextFor({ params }, READ);
      expect(await failure(guard(user('u'), permissions).canActivate(ctx))).toMatchObject({ status: 404 });
      expect(permissions.decide).not.toHaveBeenCalled();
    }
  });

  it('404 out of scope, 403 without the permission', async () => {
    const { ctx } = contextFor({ params: { orgId: ORG } }, READ);
    expect(await failure(guard(user('u'), decides('out_of_scope')).canActivate(ctx))).toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
    const { ctx: again } = contextFor({ params: { orgId: ORG } }, READ);
    expect(await failure(guard(user('u'), decides('forbidden')).canActivate(again))).toMatchObject({
      status: 403,
      code: 'FORBIDDEN',
    });
  });

  it('asks for the declared permission and the full scope from the path', async () => {
    const permissions = decides('granted');
    const { ctx, req } = contextFor({ params: { orgId: ORG, locationId: LOC } }, READ);
    await guard(user('u'), permissions).canActivate(ctx);
    expect(permissions.decide).toHaveBeenCalledWith('u', 'location.read', { organisationId: ORG, locationId: LOC });
    expect(requestContextOf(req as never)).toEqual({ userId: 'u', scope: { organisationId: ORG, locationId: LOC } });
  });

  it('requires an Idempotency-Key on mutations only, after authorization', async () => {
    const { ctx } = contextFor({ method: 'POST', params: { orgId: ORG } }, MANAGE);
    expect(await failure(guard(user('u'), decides('granted')).canActivate(ctx))).toMatchObject({
      status: 400,
      code: 'IDEMPOTENCY_KEY_REQUIRED',
    });
    // Without the permission the answer is 403, not a hint about headers.
    const { ctx: forbidden } = contextFor({ method: 'POST', params: { orgId: ORG } }, MANAGE);
    expect(await failure(guard(user('u'), decides('forbidden')).canActivate(forbidden))).toMatchObject({ status: 403 });
    const { ctx: ok } = contextFor(
      { method: 'PUT', params: { orgId: ORG }, headers: { 'Idempotency-Key': 'key-12345678' } },
      MANAGE,
    );
    await expect(guard(user('u'), decides('granted')).canActivate(ok)).resolves.toBe(true);
  });

  it('freezes the request context and builds it only once', async () => {
    const { ctx, req } = contextFor({ params: { orgId: ORG } }, READ);
    const g = guard(user('u'), decides('granted'));
    await g.canActivate(ctx);
    const context = requestContextOf(req as never);
    expect(Object.isFrozen(context) && Object.isFrozen(context.scope)).toBe(true);
    await expect(g.canActivate(ctx)).rejects.toThrow(/built once/);
  });

  it('production seams: nobody is signed in, and nothing is in scope', async () => {
    await expect(new NoSessionIdentityResolver().resolve()).resolves.toBeNull();
    await expect(new DenyAllPermissionChecker().decide()).resolves.toBe('out_of_scope');
  });
});
