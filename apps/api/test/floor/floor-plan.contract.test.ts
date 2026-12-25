import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import { ErrorEnvelope, FloorPlanPreview, FloorPlanSet } from '@guestit/contracts';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
import { startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// FEAT-041 contract tests, one per endpoint: every answer parses with its Zod
// schema and its status is declared in the OpenAPI document.

type Operation = { parameters?: { $ref: string }[]; responses: Record<string, unknown> };
const doc = JSON.parse(readFileSync(require.resolve('@guestit/contracts/openapi.json'), 'utf8')) as {
  paths: Record<string, Record<string, Operation>>;
};
const base = '/orgs/{orgId}/locations/{locationId}';
const PLAN = '/floor-plan';
const PREVIEW = '/floor-plan/import/preview';

let tdb: TestDatabase;
let app: INestApplication;
let r: Restaurant;

function check(res: request.Response, status: number, method: string, path: string, schema: z.ZodType): void {
  expect(res.status, `${method} ${path}: ${JSON.stringify(res.body)}`).toBe(status);
  const declared = Object.keys(doc.paths[`${base}${path}`]?.[method]?.responses ?? {});
  expect(declared, `${method} ${path} declares ${status}`).toContain(String(status));
  const parsed = (status < 300 ? schema : ErrorEnvelope).safeParse(res.body);
  expect(parsed.success, `${method} ${path} ${status}: ${JSON.stringify(res.body)}`).toBe(true);
}

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false });
  r = await restaurant(app, 'plan-contract');
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

describe('the floor plan endpoints match the contract', () => {
  it('both changes name the headers the server asks for', () => {
    for (const [method, path] of [
      ['post', PREVIEW],
      ['put', PLAN],
    ] as const) {
      const names = doc.paths[`${base}${path}`]![method]!.parameters!.map((p) => p.$ref.split('/').pop());
      expect(names).toEqual(expect.arrayContaining(['IdempotencyKey', 'CsrfToken']));
    }
  });

  it('read, preview, replace, and the refusals', async () => {
    const send = (
      method: 'post' | 'put',
      path: string,
      body: object,
      headers: Record<string, string> = idempotency(),
    ) => r.admin.send(method, r.path(path), body, { headers });
    const object = { Shape: 1, TableName: 'K1', PositionLeft: 10, PositionTop: 10, Width: 100, Height: 100 };
    const layout = [{ FloorName: 'Zaal', LayoutObjects: [object] }];
    check(await r.admin.send('get', r.path(PLAN)), 200, 'get', PLAN, FloorPlanSet);
    const preview = await send('post', PREVIEW, { layout });
    check(preview, 200, 'post', PREVIEW, FloorPlanPreview);
    check(await send('post', PREVIEW, { layout: [] }), 422, 'post', PREVIEW, FloorPlanPreview);
    check(await send('post', PREVIEW, { layout }, {}), 400, 'post', PREVIEW, FloorPlanPreview);
    const { fingerprint } = FloorPlanPreview.parse(preview.body);
    check(await send('put', PLAN, { layout, fingerprint: 'a'.repeat(64) }), 409, 'put', PLAN, FloorPlanSet);
    check(await send('put', PLAN, { layout, fingerprint }), 200, 'put', PLAN, FloorPlanSet);
    check(await send('put', PLAN, { layout }), 422, 'put', PLAN, FloorPlanSet);
  });
});
