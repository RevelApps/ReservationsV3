import { type CanActivate, type ExecutionContext, HttpStatus, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { CSRF_HEADER, IdempotencyKey, IDEMPOTENCY_KEY_HEADER } from '@guestit/contracts';
import type { Request } from 'express';
import { z } from 'zod';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { matchesHash } from '../identity/secrets';
import { AUTH_LIMITS } from '../identity/auth-limits';
import { demoEmailOnlySignIn } from '../identity/demo-sign-in';
import {
  ACCESS_RULE,
  type AccessRule,
  DeviceResolver,
  type Identity,
  IdentityResolver,
  PermissionChecker,
  type Reach,
  ScopeResolver,
  type ScopeSource,
  type ScopeTarget,
  type SessionPrincipal,
  TrialStatus,
} from './access';
import { attachAuthContext, attachDeviceContext, attachRequestContext } from './request-context';

const Uuid = z.uuid();
const MUTATIONS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
/** The path parameter that names the record of a scopeFrom route. */
const SCOPE_PARAM: Record<ScopeSource, string> = { membership: 'membershipId' };

/**
 * Global guard (authorize before lookup — ADR 0002). In this order:
 * 1. the route's access rule; a route without one is refused (500, never open);
 *    a public route passes;
 * 2. a trusted-device route needs a valid device cookie → otherwise 401;
 * 3. identity (the session cookie) → 401 without a valid session;
 * 4. a state-changing request needs the session's CSRF token → 403 (block B05);
 * 5. session routes: PIN sessions refused where a password session is
 *    required, and sensitive actions need a step-up within 10 minutes → 403;
 * 6. permission routes: the scope comes from :orgId / :locationId (UUIDs,
 *    otherwise 404) or, on scopeFrom routes, from the named record (unknown →
 *    404); out of scope → 404, without the permission → 403 (block B06:
 *    memberships and roles; perLocation routes also admit location grants and
 *    record the reach); step-up where the route asks for it; mutations need a
 *    valid Idempotency-Key → 400; platform routes (block B27a) count only
 *    platform grants: none → 404, without the permission → 403; a mutation
 *    in an organisation whose trial has ended its grace period → 403
 *    TRIAL_READ_ONLY (block B28b; DR-83 a — reads, exports and the
 *    session's own routes stay open; platform routes such as the conversion
 *    are not tenant routes);
 * 7. the request context is built, once.
 * Only then does the handler load anything.
 */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(IdentityResolver) private readonly identities: IdentityResolver,
    @Inject(PermissionChecker) private readonly permissions: PermissionChecker,
    @Inject(DeviceResolver) private readonly devices: DeviceResolver,
    @Inject(ScopeResolver) private readonly scopes: ScopeResolver,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(TrialStatus) private readonly trials: TrialStatus,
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

    if (rule.kind === 'trusted_device') {
      const device = await this.devices.resolve(request);
      if (!device) throw deviceNotTrusted();
      attachDeviceContext(request, device);
      return true;
    }

    const identity = await this.identities.resolve(request);
    if (!identity) throw ApiError.unauthenticated();
    if (MUTATIONS.has(request.method) && !csrfValid(identity, request.header(CSRF_HEADER))) throw csrfInvalid();

    if (rule.kind === 'session') {
      const session = identity.session;
      if (!session) throw ApiError.unauthenticated();
      if (rule.passwordOnly && session.authMethod === 'pin') throw passwordSessionRequired();
      if (rule.stepUp && !this.steppedUp(session)) throw stepUpRequired();
      attachAuthContext(request, { userId: identity.userId, session });
      return true;
    }

    if (rule.platform) {
      if (!identity.session) throw ApiError.unauthenticated();
      const decision = await this.permissions.decidePlatform(identity.userId, rule.permission);
      if (decision === 'out_of_scope') throw ApiError.notFound();
      if (decision !== 'granted') throw ApiError.forbidden();
      if (rule.stepUp && !(identity.session && this.steppedUp(identity.session))) throw stepUpRequired();
      if (MUTATIONS.has(request.method) && !IdempotencyKey.safeParse(request.header(IDEMPOTENCY_KEY_HEADER)).success) {
        throw idempotencyKeyRequired();
      }
      attachAuthContext(request, { userId: identity.userId, session: identity.session });
      return true;
    }

    const scope = rule.scopeFrom
      ? await this.scopeOfRecord(rule.scopeFrom, request.params as Record<string, string | undefined>)
      : scopeOfPath(request.params as { orgId?: string; locationId?: string });

    let reach: Reach = 'all';
    if (rule.perLocation && scope.locationId === undefined) {
      const reached = await this.permissions.reach(identity.userId, rule.permission, scope.organisationId);
      if (reached.decision === 'out_of_scope') throw ApiError.notFound();
      if (reached.decision !== 'granted') throw ApiError.forbidden();
      reach = reached.reach;
    } else {
      const decision = await this.permissions.decide(identity.userId, rule.permission, scope);
      if (decision === 'out_of_scope') throw ApiError.notFound();
      if (decision !== 'granted') throw ApiError.forbidden();
      if (rule.advanced && (await this.permissions.decide(identity.userId, 'settings.modify', scope)) !== 'granted') {
        throw ApiError.forbidden();
      }
    }
    if (rule.stepUp && !(identity.session && this.steppedUp(identity.session))) throw stepUpRequired();
    if (MUTATIONS.has(request.method) && !rule.allowReadOnly && (await this.trials.readOnly(scope.organisationId))) {
      throw trialReadOnly();
    }

    if (MUTATIONS.has(request.method) && !IdempotencyKey.safeParse(request.header(IDEMPOTENCY_KEY_HEADER)).success) {
      throw idempotencyKeyRequired();
    }

    attachRequestContext(request, { userId: identity.userId, scope, reach });
    if (identity.session) attachAuthContext(request, { userId: identity.userId, session: identity.session });
    return true;
  }

  private async scopeOfRecord(source: ScopeSource, params: Record<string, string | undefined>): Promise<ScopeTarget> {
    const id = params[SCOPE_PARAM[source]];
    if (!id || !Uuid.safeParse(id).success) throw ApiError.notFound();
    const scope = await this.scopes.resolve(source, id);
    if (!scope) throw ApiError.notFound();
    return scope;
  }

  private steppedUp(session: SessionPrincipal): boolean {
    // Demo switch (DR-195): no step-up while a sign-in needs no proof either.
    if (demoEmailOnlySignIn()) return true;
    return session.stepUpAt !== null && this.clock.now().getTime() - session.stepUpAt.getTime() < AUTH_LIMITS.stepUpMs;
  }
}

function scopeOfPath(params: { orgId?: string; locationId?: string }): ScopeTarget {
  const { orgId, locationId } = params;
  if (!orgId || !Uuid.safeParse(orgId).success) throw ApiError.notFound();
  if (locationId !== undefined && !Uuid.safeParse(locationId).success) throw ApiError.notFound();
  return { organisationId: orgId, ...(locationId ? { locationId } : {}) };
}

function csrfValid(identity: Identity, presented: string | undefined): boolean {
  if (identity.csrfExempt) return true;
  return identity.session !== undefined && matchesHash(presented, identity.session.csrfTokenHash);
}

function csrfInvalid(): ApiError {
  return new ApiError(
    HttpStatus.FORBIDDEN,
    'auth',
    'CSRF_INVALID',
    `Send the session's CSRF token in the ${CSRF_HEADER} header.`,
  );
}

function idempotencyKeyRequired(): ApiError {
  return new ApiError(
    HttpStatus.BAD_REQUEST,
    'validation',
    'IDEMPOTENCY_KEY_REQUIRED',
    `Send an ${IDEMPOTENCY_KEY_HEADER} header (8–128 characters) with every change.`,
  );
}

function trialReadOnly(): ApiError {
  return new ApiError(
    HttpStatus.FORBIDDEN,
    'auth',
    'TRIAL_READ_ONLY',
    'The trial has ended: you can read and download the data, not change it. Contact Guestit to become a customer.',
  );
}

function stepUpRequired(): ApiError {
  return new ApiError(HttpStatus.FORBIDDEN, 'auth', 'STEP_UP_REQUIRED', 'Confirm your password to continue.');
}

function passwordSessionRequired(): ApiError {
  return new ApiError(
    HttpStatus.FORBIDDEN,
    'auth',
    'PASSWORD_SESSION_REQUIRED',
    'Sign in with your password for this action.',
  );
}

function deviceNotTrusted(): ApiError {
  return new ApiError(HttpStatus.UNAUTHORIZED, 'auth', 'DEVICE_NOT_TRUSTED', 'This device is not trusted.');
}
