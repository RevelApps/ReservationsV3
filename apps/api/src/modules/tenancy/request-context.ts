import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import type { TenantContext } from '../../database/tenant-context';

/**
 * The request context (docs/multistore/MULTI-TENANT-ARCHITECTURE.md § Enforcing
 * isolation, lock 1): the authenticated user and the scope taken from the
 * path, built once by the AccessGuard after authorization and passed down the
 * call chain. Services and repositories receive it; nothing reads scope from
 * a request body.
 */
export interface RequestContext {
  userId: string;
  scope: TenantContext;
}

const KEY = Symbol('guestit.requestContext');

type WithContext = Request & { [KEY]?: RequestContext };

export function attachRequestContext(request: Request, context: RequestContext): void {
  if ((request as WithContext)[KEY]) throw new Error('request context is built once per request');
  (request as WithContext)[KEY] = Object.freeze({ ...context, scope: Object.freeze({ ...context.scope }) });
}

export function requestContextOf(request: Request): RequestContext {
  const context = (request as WithContext)[KEY];
  // Only reachable on a route without @RequirePermission — a programming error.
  if (!context) throw new Error('no request context: the route does not declare a permission');
  return context;
}

/** Controller parameter: the request context of a permission-protected route. */
export const Ctx = createParamDecorator((_data: unknown, ctx: ExecutionContext): RequestContext => {
  return requestContextOf(ctx.switchToHttp().getRequest<Request>());
});
