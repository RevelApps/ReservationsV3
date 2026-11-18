import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import {
  ApplyPlanResult,
  DEFAULT_WEIGHTS,
  ErrorEnvelope,
  LocationOptimizerConfig,
  OrganisationOptimizerConfig,
  Plan,
} from '@guestit/contracts';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { createStaff } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { OptimizerBudget } from '../../src/modules/optimizer/optimizer.service';
import { applyBody, dinner, wasteful } from './optimizer-setup';

// Block B19 contract tests, one per endpoint: every answer parses with its Zod
// schema and its status is declared in the OpenAPI document — the success,
// STALE_PLAN, the refused weight and OPTIMIZER_UNAVAILABLE included.

const doc = JSON.parse(readFileSync(require.resolve('@guestit/contracts/openapi.json'), 'utf8')) as {
  paths: Record<string, Record<string, { responses: Record<string, unknown> }>>;
};

let tdb: TestDatabase;
let app: INestApplication;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T17:32:00.000Z'));
const base = '/orgs/{orgId}/locations/{locationId}';
const DATE = '2026-09-28';

function check(res: request.Response, method: string, path: string, schema: z.ZodType): void {
  const declared = Object.keys(doc.paths[path]?.[method]?.responses ?? {});
  expect(declared, `${method} ${path} declares ${res.status}`).toContain(String(res.status));
  const parsed = (res.status < 300 ? schema : ErrorEnvelope).safeParse(res.body);
  expect(parsed.success, `${method} ${path} ${res.status}: ${JSON.stringify(res.body)}`).toBe(true);
}

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'optimizer-contract');
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

describe('optimizer endpoints match the contract', () => {
  it('configuration: HQ and location, read, change and a refused weight', async () => {
    const org = `/orgs/${r.scope.organisationId}/optimizer/config`;
    const hq = await r.admin.send('get', org);
    check(hq, 'get', '/orgs/{orgId}/optimizer/config', OrganisationOptimizerConfig);
    const put = await r.admin.send(
      'put',
      org,
      { weights: DEFAULT_WEIGHTS, cutoffMinutes: 120, version: 0 },
      {
        headers: idempotency(),
      },
    );
    check(put, 'put', '/orgs/{orgId}/optimizer/config', OrganisationOptimizerConfig);
    const refused = await r.admin.send(
      'put',
      org,
      { weights: { ...DEFAULT_WEIGHTS, walkInBuffer: 1 }, cutoffMinutes: 120, version: 1 },
      { headers: idempotency() },
    );
    expect(refused.status).toBe(422);
    check(refused, 'put', '/orgs/{orgId}/optimizer/config', OrganisationOptimizerConfig);
    const location = await r.admin.send('get', r.path('/optimizer/config'));
    check(location, 'get', `${base}/optimizer/config`, LocationOptimizerConfig);
    const own = await r.admin.send(
      'put',
      r.path('/optimizer/config'),
      { overrides: { weights: null, cutoffMinutes: 60 }, version: 0 },
      { headers: idempotency() },
    );
    check(own, 'put', `${base}/optimizer/config`, LocationOptimizerConfig);
    const stale = await r.admin.send(
      'put',
      r.path('/optimizer/config'),
      { overrides: { weights: null, cutoffMinutes: null }, version: 0 },
      { headers: idempotency() },
    );
    expect(stale.status).toBe(409);
    check(stale, 'put', `${base}/optimizer/config`, LocationOptimizerConfig);
  });

  it('plan, apply, STALE_PLAN and an unknown service', async () => {
    await wasteful(r, DATE, '19:00');
    const planned = await r.admin.send(
      'post',
      r.path('/assignments/plan'),
      { date: DATE, serviceId: dinner(r, DATE) },
      { headers: idempotency() },
    );
    check(planned, 'post', `${base}/assignments/plan`, Plan);
    const plan = Plan.parse(planned.body);
    const applied = await r.admin.send('post', r.path('/assignments/plan/apply'), applyBody(plan), {
      headers: idempotency(),
    });
    check(applied, 'post', `${base}/assignments/plan/apply`, ApplyPlanResult);
    const again = await r.admin.send('post', r.path('/assignments/plan/apply'), applyBody(plan), {
      headers: idempotency(),
    });
    expect(again.status).toBe(409);
    check(again, 'post', `${base}/assignments/plan/apply`, ApplyPlanResult);
    const unknown = await r.admin.send(
      'post',
      r.path('/assignments/plan'),
      { date: DATE, serviceId: r.lateId },
      { headers: idempotency() },
    );
    expect(unknown.status).toBe(422);
    check(unknown, 'post', `${base}/assignments/plan`, Plan);
  });

  it('503 OPTIMIZER_UNAVAILABLE is declared', async () => {
    const slow = await startTestApp({
      url: tdb.appUrl,
      memberships: false,
      clock,
      optimizerBudget: new OptimizerBudget(0, 0),
    });
    try {
      const user = await createStaff(slow);
      await grant(slow, user.id, { organisationId: r.scope.organisationId }, 'organisation_admin');
      const staff = await signIn(slow, user.email);
      const res = await staff.send(
        'post',
        r.path('/assignments/plan'),
        { date: DATE, serviceId: dinner(r, DATE) },
        { headers: idempotency() },
      );
      expect(res.status).toBe(503);
      check(res, 'post', `${base}/assignments/plan`, Plan);
    } finally {
      await slow.close();
    }
  });
});
