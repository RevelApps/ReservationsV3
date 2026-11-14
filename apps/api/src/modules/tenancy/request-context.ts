import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import type { TenantContext } from '../../database/tenant-context';
import type { DevicePrincipal, Reach, SessionPrincipal } from './access';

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
  /**
   * The locations of the organisation this user reaches with the route's
   * permission (block B06): `all`, or a list on perLocation routes reached
   * through location grants. Lists narrow what the handler shows or accepts.
   */
  reach: Reach;
}

const KEY = Symbol('guestit.requestContext');

type WithContext = Request & { [KEY]?: RequestContext };

export function attachRequestContext(request: Request, context: RequestContext): void {
  if ((request as WithContext)[KEY]) throw new Error('request context is built once per request');
  (request as WithContext)[KEY] = Object.freeze({
    ...context,
    scope: Object.freeze({ ...context.scope }),
    reach: context.reach === 'all' ? 'all' : Object.freeze([...context.reach]),
  });
}

export function requestContextOf(request: Request): RequestContext {
  const context = (request as WithContext)[KEY];
  // Only reachable on a route without @RequirePermission — a programming error.
  if (!context) throw new Error('no request context: the route does not declare a permission');
  return context;
}

/** The request context when the guard built one (permission routes), otherwise undefined. */
export function optionalRequestContext(request: Request): RequestContext | undefined {
  return (request as WithContext)[KEY];
}

/** Controller parameter: the request context of a permission-protected route. */
export const Ctx = createParamDecorator((_data: unknown, ctx: ExecutionContext): RequestContext => {
  return requestContextOf(ctx.switchToHttp().getRequest<Request>());
});

/**
 * The signed-in user and their session (block B05), attached by the guard on
 * session routes and on permission routes reached with a session.
 */
export interface AuthContext {
  userId: string;
  session: SessionPrincipal;
}

const AUTH_KEY = Symbol('guestit.authContext');
const DEVICE_KEY = Symbol('guestit.deviceContext');

type WithAuth = Request & { [AUTH_KEY]?: AuthContext; [DEVICE_KEY]?: DevicePrincipal };

export function attachAuthContext(request: Request, context: AuthContext): void {
  if ((request as WithAuth)[AUTH_KEY]) throw new Error('auth context is built once per request');
  (request as WithAuth)[AUTH_KEY] = Object.freeze({ ...context });
}

export function attachDeviceContext(request: Request, device: DevicePrincipal): void {
  if ((request as WithAuth)[DEVICE_KEY]) throw new Error('device context is built once per request');
  (request as WithAuth)[DEVICE_KEY] = Object.freeze({ ...device });
}

/** Controller parameter: the session of a @RequireSession() route. */
export const Auth = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthContext => {
  const context = (ctx.switchToHttp().getRequest<Request>() as WithAuth)[AUTH_KEY];
  if (!context) throw new Error('no auth context: the route does not declare @RequireSession()');
  return context;
});

/** Controller parameter: the trusted device of a @RequireTrustedDevice() route. */
export const Device = createParamDecorator((_data: unknown, ctx: ExecutionContext): DevicePrincipal => {
  const device = (ctx.switchToHttp().getRequest<Request>() as WithAuth)[DEVICE_KEY];
  if (!device) throw new Error('no device context: the route does not declare @RequireTrustedDevice()');
  return device;
});
