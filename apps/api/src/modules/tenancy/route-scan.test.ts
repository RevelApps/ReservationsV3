import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { DiscoveryService, MetadataScanner } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { AppModule } from '../../app.module';
import { ACCESS_RULE, type AccessRule } from './access';

// Route scan (blocks B04, B05; extended by block B06): every route of the
// application declares an access rule; every permission-protected route sits
// under /orgs/:orgId, so the guard always has a scope to authorize before the
// handler looks anything up; the public, trusted-device and sensitive
// (step-up) routes are pinned one by one, so a new open route fails here.

interface Route {
  route: string;
  rule: AccessRule | undefined;
}

async function routes(): Promise<Route[]> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule], providers: [DiscoveryService] }).compile();
  const discovery = moduleRef.get(DiscoveryService);
  const scanner = new MetadataScanner();
  const found: Route[] = [];
  for (const wrapper of discovery.getControllers()) {
    const type = wrapper.metatype as (new (...args: never[]) => object) | undefined;
    if (!type) continue;
    const base = String(Reflect.getMetadata(PATH_METADATA, type) ?? '');
    const classRule = Reflect.getMetadata(ACCESS_RULE, type) as AccessRule | undefined;
    for (const name of scanner.getAllMethodNames(type.prototype)) {
      const handler = (type.prototype as Record<string, unknown>)[name] as object;
      const path = Reflect.getMetadata(PATH_METADATA, handler) as string | undefined;
      if (path === undefined) continue;
      const method = RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler) as number];
      const rule = (Reflect.getMetadata(ACCESS_RULE, handler) as AccessRule | undefined) ?? classRule;
      found.push({ route: `${method} /${[base, path].filter((p) => p && p !== '/').join('/')}`, rule });
    }
  }
  await moduleRef.close();
  return found;
}

describe('route scan (block B04)', () => {
  it('finds the application routes', async () => {
    const all = (await routes()).map((r) => r.route).sort();
    expect(all).toEqual([
      'DELETE /auth/devices/:deviceId',
      'DELETE /auth/sessions',
      'DELETE /auth/sessions/:sessionId',
      'GET /auth/devices/:deviceId/staff',
      'GET /auth/sessions',
      'GET /health',
      'GET /health/ready',
      'GET /me',
      'GET /orgs/:orgId/locations',
      'GET /orgs/:orgId/locations/:locationId',
      'POST /auth/devices',
      'POST /auth/email/verify',
      'POST /auth/login',
      'POST /auth/logout',
      'POST /auth/password/forgot',
      'POST /auth/password/reset',
      'POST /auth/pin-switch',
      'POST /auth/step-up',
      'POST /orgs/:orgId/locations',
      'PUT /auth/password',
      'PUT /auth/pin',
      'PUT /orgs/:orgId/locations/:locationId',
    ]);
  });

  it('every route declares an access rule', async () => {
    const undeclared = (await routes()).filter((r) => !r.rule).map((r) => r.route);
    expect(undeclared).toEqual([]);
  });

  it('only health checks and the sign-in routes that precede a session are public', async () => {
    const open = (await routes()).filter((r) => r.rule?.kind === 'public').map((r) => r.route);
    expect(open.sort()).toEqual([
      'GET /health',
      'GET /health/ready',
      'POST /auth/email/verify',
      'POST /auth/login',
      'POST /auth/password/forgot',
      'POST /auth/password/reset',
    ]);
  });

  it('only the PIN-switch routes are reached with a trusted-device cookie', async () => {
    const device = (await routes()).filter((r) => r.rule?.kind === 'trusted_device').map((r) => r.route);
    expect(device.sort()).toEqual(['GET /auth/devices/:deviceId/staff', 'POST /auth/pin-switch']);
  });

  it('sensitive actions demand a step-up; setting the PIN demands a password session', async () => {
    const byRoute = new Map((await routes()).map((r) => [r.route, r.rule]));
    for (const route of ['PUT /auth/password', 'POST /auth/devices', 'DELETE /auth/devices/:deviceId']) {
      expect(byRoute.get(route), route).toMatchObject({ kind: 'session', stepUp: true });
    }
    expect(byRoute.get('PUT /auth/pin')).toMatchObject({ kind: 'session', passwordOnly: true });
  });

  it('session routes without a tenant scope stay under /auth and /me', async () => {
    for (const r of (await routes()).filter((x) => x.rule?.kind === 'session')) {
      expect(r.route, r.route).toMatch(/^[A-Z]+ \/(auth\/|me$)/);
    }
  });

  it('every permission-protected route is scoped by /orgs/:orgId', async () => {
    const protectedRoutes = (await routes()).filter((r) => r.rule?.kind === 'permission');
    expect(protectedRoutes.length).toBeGreaterThan(0);
    for (const r of protectedRoutes) expect(r.route, r.route).toMatch(/^[A-Z]+ \/orgs\/:orgId(\/|$)/);
  });

  it('mutations require location.manage, reads location.read', async () => {
    for (const r of (await routes()).filter((x) => x.route.includes('/locations'))) {
      const expected = r.route.startsWith('GET') ? 'location.read' : 'location.manage';
      expect(r.rule, r.route).toEqual({ kind: 'permission', permission: expected });
    }
  });
});
