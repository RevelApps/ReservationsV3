import 'reflect-metadata';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { NoMembershipLookup } from '../authorization/membership-lookup';
import { sha256 } from '../identity/secrets';
import {
  ACCESS_RULE,
  type AccessDecision,
  type AccessRule,
  DenyAllPermissionChecker,
  type DevicePrincipal,
  type DeviceResolver,
  type IdentityResolver,
  PermissionChecker,
  type ReachDecision,
  type ScopeResolver,
  NoTrialStatus,
  type SessionPrincipal,
  type TrialStatus,
} from './access';
import { AccessGuard } from './access.guard';
import { requestContextOf } from './request-context';

// The order of the AccessGuard (blocks B04, B05, B06): rule → device or
// identity → CSRF on mutations → session rules (password only, step-up) or
// scope (path ids, or the named record) and permission (or reach) →
// Idempotency-Key → request context. Each step fails closed.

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

// B04's cases use a cookie-less test identity (csrfExempt, as test/support does).
const user = (userId: string | null): IdentityResolver => ({
  resolve: () => Promise.resolve(userId ? { userId, csrfExempt: true } : null),
});
const decides = (decision: AccessDecision) =>
  ({ decide: vi.fn(() => Promise.resolve(decision)) }) as PermissionChecker & {
    decide: ReturnType<typeof vi.fn>;
  };
const NOW = new Date('2026-11-13T12:00:00Z');
class FixedClock extends Clock {
  constructor(private readonly at: Date = NOW) {
    super();
  }
  now(): Date {
    return this.at;
  }
}
const noDevice: DeviceResolver = { resolve: () => Promise.resolve(null) };
const noScopes: ScopeResolver = { resolve: () => Promise.resolve(null) };
const guard = (
  identities: IdentityResolver,
  permissions: PermissionChecker,
  devices: DeviceResolver = noDevice,
  clock: Clock = new FixedClock(),
  scopes: ScopeResolver = noScopes,
  trials: TrialStatus = new NoTrialStatus(),
) => new AccessGuard(new Reflector(), identities, permissions, devices, scopes, clock, trials);

const CSRF = 'csrf-token-of-the-session';
function session(overrides: Partial<SessionPrincipal> = {}): SessionPrincipal {
  return {
    id: 's1',
    userId: 'u',
    authMethod: 'password',
    activeOrganisationId: null,
    activeLocationId: null,
    trustedDeviceId: null,
    stepUpAt: null,
    csrfTokenHash: sha256(CSRF),
    idleExpiresAt: new Date('2026-11-20T12:00:00Z'),
    absoluteExpiresAt: new Date('2026-12-13T12:00:00Z'),
    ...overrides,
  };
}
/** A production-shaped identity: a session, no CSRF exemption. */
const signedIn = (overrides: Partial<SessionPrincipal> = {}): IdentityResolver => ({
  resolve: () => Promise.resolve({ userId: 'u', session: session(overrides) }),
});
const SESSION: AccessRule = { kind: 'session' };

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
    expect(requestContextOf(req as never)).toEqual({
      userId: 'u',
      scope: { organisationId: ORG, locationId: LOC },
      reach: 'all',
    });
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

  it('refuses every mutation of a read-only trial organisation after authorization, never a read (block B28b)', async () => {
    const readOnly = { readOnly: vi.fn(() => Promise.resolve(true)) };
    const key = { 'Idempotency-Key': 'key-12345678' };
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const { ctx } = contextFor({ method, params: { orgId: ORG, locationId: LOC }, headers: key }, MANAGE);
      expect(
        await failure(
          guard(user('u'), decides('granted'), noDevice, new FixedClock(), noScopes, readOnly).canActivate(ctx),
        ),
      ).toMatchObject({ status: 403, code: 'TRIAL_READ_ONLY' });
    }
    expect(readOnly.readOnly).toHaveBeenCalledWith(ORG);
    // An export route declared allowReadOnly stays open.
    const { ctx: exported } = contextFor(
      { method: 'POST', params: { orgId: ORG }, headers: key },
      { kind: 'permission', permission: 'guest.export', allowReadOnly: true },
    );
    await expect(
      guard(user('u'), decides('granted'), noDevice, new FixedClock(), noScopes, readOnly).canActivate(exported),
    ).resolves.toBe(true);
    // A read passes without asking.
    readOnly.readOnly.mockClear();
    const { ctx: read } = contextFor({ params: { orgId: ORG } }, READ);
    await expect(
      guard(user('u'), decides('granted'), noDevice, new FixedClock(), noScopes, readOnly).canActivate(read),
    ).resolves.toBe(true);
    expect(readOnly.readOnly).not.toHaveBeenCalled();
    // Out of scope stays 404 and without the permission 403: the trial is never revealed first.
    const { ctx: outside } = contextFor({ method: 'POST', params: { orgId: ORG }, headers: key }, MANAGE);
    expect(
      await failure(
        guard(user('u'), decides('out_of_scope'), noDevice, new FixedClock(), noScopes, readOnly).canActivate(outside),
      ),
    ).toMatchObject({ status: 404 });
    expect(readOnly.readOnly).not.toHaveBeenCalled();
  });

  it('freezes the request context and builds it only once', async () => {
    const { ctx, req } = contextFor({ params: { orgId: ORG } }, READ);
    const g = guard(user('u'), decides('granted'));
    await g.canActivate(ctx);
    const context = requestContextOf(req as never);
    expect(Object.isFrozen(context) && Object.isFrozen(context.scope)).toBe(true);
    await expect(g.canActivate(ctx)).rejects.toThrow(/built once/);
  });

  it('the seams fail closed by default: nothing is in scope and nobody has a membership', async () => {
    await expect(new DenyAllPermissionChecker().decide()).resolves.toBe('out_of_scope');
    await expect(new NoMembershipLookup().hasLocationAccess()).resolves.toBe(false);
    await expect(new NoMembershipLookup().staffAtLocation()).resolves.toEqual([]);
  });
});

describe('AccessGuard (block B05)', () => {
  it('a session route needs a session: 401 without one, and for a sessionless test identity', async () => {
    const { ctx } = contextFor({}, SESSION);
    expect(await failure(guard(user(null), decides('granted')).canActivate(ctx))).toMatchObject({ status: 401 });
    const { ctx: again } = contextFor({}, SESSION);
    expect(await failure(guard(user('u'), decides('granted')).canActivate(again))).toMatchObject({ status: 401 });
    const { ctx: ok } = contextFor({}, SESSION);
    await expect(guard(signedIn(), decides('granted')).canActivate(ok)).resolves.toBe(true);
  });

  it('refuses a state-changing request without the session’s CSRF token (acceptance 7)', async () => {
    for (const headers of [{}, { 'X-CSRF-Token': 'wrong' }, { 'X-CSRF-Token': '' }] as Record<string, string>[]) {
      for (const rule of [SESSION, MANAGE]) {
        const { ctx } = contextFor({ method: 'POST', params: { orgId: ORG }, headers }, rule);
        expect(await failure(guard(signedIn(), decides('granted')).canActivate(ctx))).toMatchObject({
          status: 403,
          code: 'CSRF_INVALID',
        });
      }
    }
    const { ctx } = contextFor({ method: 'POST', headers: { 'X-CSRF-Token': CSRF } }, SESSION);
    await expect(guard(signedIn(), decides('granted')).canActivate(ctx)).resolves.toBe(true);
    // Reads need no token.
    const { ctx: read } = contextFor({ method: 'GET' }, SESSION);
    await expect(guard(signedIn(), decides('granted')).canActivate(read)).resolves.toBe(true);
  });

  it('a step-up holds for 10 minutes, then the sensitive action is refused again (acceptance 5)', async () => {
    const rule: AccessRule = { kind: 'session', stepUp: true };
    const cases: [Date | null, boolean][] = [
      [null, false],
      [new Date(NOW.getTime() - 9 * 60_000), true],
      [new Date(NOW.getTime() - 10 * 60_000), false],
    ];
    for (const [stepUpAt, allowed] of cases) {
      const { ctx } = contextFor({}, rule);
      const result = guard(signedIn({ stepUpAt, authMethod: 'pin' }), decides('granted')).canActivate(ctx);
      if (allowed) await expect(result).resolves.toBe(true);
      else expect(await failure(result)).toMatchObject({ status: 403, code: 'STEP_UP_REQUIRED' });
    }
  });

  it('a permission route that asks for step-up checks it after scope (out of scope stays 404)', async () => {
    const rule: AccessRule = { kind: 'permission', permission: 'device.trust', stepUp: true };
    const { ctx } = contextFor({ params: { orgId: ORG } }, rule);
    expect(await failure(guard(signedIn(), decides('out_of_scope')).canActivate(ctx))).toMatchObject({ status: 404 });
    const { ctx: inScope } = contextFor({ params: { orgId: ORG } }, rule);
    expect(await failure(guard(signedIn(), decides('granted')).canActivate(inScope))).toMatchObject({
      code: 'STEP_UP_REQUIRED',
    });
  });

  it('refuses a PIN session where a password session is required', async () => {
    const rule: AccessRule = { kind: 'session', passwordOnly: true };
    const { ctx } = contextFor({}, rule);
    expect(await failure(guard(signedIn({ authMethod: 'pin' }), decides('granted')).canActivate(ctx))).toMatchObject({
      status: 403,
      code: 'PASSWORD_SESSION_REQUIRED',
    });
  });

  it('a trusted-device route needs the device cookie and never asks for a user', async () => {
    const identities = { resolve: vi.fn() };
    const rule: AccessRule = { kind: 'trusted_device' };
    const { ctx } = contextFor({ method: 'POST' }, rule);
    expect(await failure(guard(identities, decides('granted')).canActivate(ctx))).toMatchObject({
      status: 401,
      code: 'DEVICE_NOT_TRUSTED',
    });
    const device: DevicePrincipal = { deviceId: 'd', organisationId: ORG, locationId: LOC };
    const { ctx: ok } = contextFor({ method: 'POST' }, rule);
    await expect(
      guard(identities, decides('granted'), { resolve: () => Promise.resolve(device) }).canActivate(ok),
    ).resolves.toBe(true);
    expect(identities.resolve).not.toHaveBeenCalled();
  });
});

describe('AccessGuard (block B06)', () => {
  const PER_LOCATION: AccessRule = { kind: 'permission', permission: 'user.manage', perLocation: true };
  const BY_MEMBERSHIP: AccessRule = { kind: 'permission', permission: 'user.manage', scopeFrom: 'membership' };
  const MEMBERSHIP = '0192f0a0-0000-7000-8000-0000000000b1';
  const reaching = (decision: ReachDecision): PermissionChecker =>
    ({
      decide: vi.fn(() => Promise.reject(new Error('decide must not be asked'))),
      reach: vi.fn(() => Promise.resolve(decision)),
    }) as unknown as PermissionChecker;

  it('a perLocation route admits location grants and records the reach', async () => {
    const { ctx, req } = contextFor({ params: { orgId: ORG } }, PER_LOCATION);
    await guard(user('u'), reaching({ decision: 'granted', reach: [LOC] })).canActivate(ctx);
    expect(requestContextOf(req as never)).toEqual({ userId: 'u', scope: { organisationId: ORG }, reach: [LOC] });
    const { ctx: none } = contextFor({ params: { orgId: ORG } }, PER_LOCATION);
    expect(await failure(guard(user('u'), reaching({ decision: 'out_of_scope' })).canActivate(none))).toMatchObject({
      status: 404,
    });
    const { ctx: forbidden } = contextFor({ params: { orgId: ORG } }, PER_LOCATION);
    expect(await failure(guard(user('u'), reaching({ decision: 'forbidden' })).canActivate(forbidden))).toMatchObject({
      status: 403,
    });
  });

  it('without the perLocation option an organisation route asks decide (organisation-wide grants only)', async () => {
    const permissions = decides('granted');
    const { ctx } = contextFor({ params: { orgId: ORG } }, READ);
    await guard(user('u'), permissions).canActivate(ctx);
    expect(permissions.decide).toHaveBeenCalledWith('u', 'location.read', { organisationId: ORG });
  });

  it('the port’s default reach is all with an organisation-wide grant, and nothing otherwise', async () => {
    class Fixed extends PermissionChecker {
      constructor(private readonly decision: AccessDecision) {
        super();
      }
      decide(): Promise<AccessDecision> {
        return Promise.resolve(this.decision);
      }
    }
    await expect(new Fixed('granted').reach('u', 'user.manage', ORG)).resolves.toEqual({
      decision: 'granted',
      reach: 'all',
    });
    await expect(new Fixed('forbidden').reach('u', 'user.manage', ORG)).resolves.toEqual({ decision: 'forbidden' });
  });

  it('a scopeFrom route looks the record up first: malformed or unknown → 404, without a permission check', async () => {
    for (const membershipId of [undefined, 'not-a-uuid']) {
      const scopes = { resolve: vi.fn(() => Promise.resolve(null)) };
      const permissions = decides('granted');
      const params: Record<string, string> = membershipId ? { membershipId } : {};
      const { ctx } = contextFor({ params }, BY_MEMBERSHIP);
      const refused = guard(user('u'), permissions, noDevice, new FixedClock(), scopes);
      expect(await failure(refused.canActivate(ctx))).toMatchObject({ status: 404 });
      expect(scopes.resolve).not.toHaveBeenCalled();
      expect(permissions.decide).not.toHaveBeenCalled();
    }
    const permissions = decides('granted');
    const { ctx } = contextFor({ params: { membershipId: MEMBERSHIP } }, BY_MEMBERSHIP);
    expect(await failure(guard(user('u'), permissions).canActivate(ctx))).toMatchObject({ status: 404 });
    expect(permissions.decide).not.toHaveBeenCalled();
  });

  it('a scopeFrom route authorizes the record’s scope exactly like a path scope', async () => {
    const scopes: ScopeResolver = { resolve: () => Promise.resolve({ organisationId: ORG, locationId: LOC }) };
    const permissions = decides('granted');
    const { ctx, req } = contextFor({ params: { membershipId: MEMBERSHIP } }, BY_MEMBERSHIP);
    await guard(user('u'), permissions, noDevice, new FixedClock(), scopes).canActivate(ctx);
    expect(permissions.decide).toHaveBeenCalledWith('u', 'user.manage', { organisationId: ORG, locationId: LOC });
    expect(requestContextOf(req as never).scope).toEqual({ organisationId: ORG, locationId: LOC });
    const { ctx: outside } = contextFor({ params: { membershipId: MEMBERSHIP } }, BY_MEMBERSHIP);
    const denied = guard(user('u'), decides('out_of_scope'), noDevice, new FixedClock(), scopes);
    expect(await failure(denied.canActivate(outside))).toMatchObject({ status: 404 });
  });
});
