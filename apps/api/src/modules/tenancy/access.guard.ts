import { type CanActivate, type ExecutionContext, HttpStatus, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IdempotencyKey, IDEMPOTENCY_KEY_HEADER } from '@guestit/contracts';
import type { Request } from 'express';
import { z } from 'zod';
import { ApiError } from '../../common/api-error';
import { ACCESS_RULE, type AccessRule, IdentityResolver, PermissionChecker } from './access';
import { attachRequestContext } from './request-context';

const Uuid = z.uuid();
const MUTATIONS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Global guard, in this order (authorize before lookup — ADR 0002):
 * 1. the route's access rule; a route without one is refused (500, never open);
 * 2. identity → 401 without a signed-in user;
 * 3. :orgId / :locationId must be UUIDs → otherwise 404 (an invalid id is just unknown);
 * 4. permission and scope → 404 out of scope, 403 without the permission;
 * 5. mutations need a valid Idempotency-Key → 400;
 * 6. the request context is built, once.
 * Only then does the handler load anything.
 */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(IdentityResolver) private readonly identities: IdentityResolver,
    @Inject(PermissionChecker) private readonly permissions: PermissionChecker,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const rule = this.reflector.getAllAndOverride<AccessRule | undefined>(ACCESS_RULE, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!rule) {
      throw new Error(`route ${context.getClass().name}.${context.getHandler().name} declares no access rule`);
    }
    if (rule.kind === 'public') return true;

    const request = context.switchToHttp().getRequest<Request>();
    const identity = await this.identities.resolve(request);
    if (!identity) throw ApiError.unauthenticated();

    const { orgId, locationId } = request.params as { orgId?: string; locationId?: string };
    if (!orgId || !Uuid.safeParse(orgId).success) throw ApiError.notFound();
    if (locationId !== undefined && !Uuid.safeParse(locationId).success) throw ApiError.notFound();
    const scope = { organisationId: orgId, ...(locationId ? { locationId } : {}) };

    const decision = await this.permissions.decide(identity.userId, rule.permission, scope);
    if (decision === 'out_of_scope') throw ApiError.notFound();
    if (decision !== 'granted') throw ApiError.forbidden();

    if (MUTATIONS.has(request.method) && !IdempotencyKey.safeParse(request.header(IDEMPOTENCY_KEY_HEADER)).success) {
      throw new ApiError(
        HttpStatus.BAD_REQUEST,
        'validation',
        'IDEMPOTENCY_KEY_REQUIRED',
        `Send an ${IDEMPOTENCY_KEY_HEADER} header (8–128 characters) with every change.`,
      );
    }

    attachRequestContext(request, { userId: identity.userId, scope });
    return true;
  }
}
