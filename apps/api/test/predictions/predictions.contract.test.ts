import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import { ErrorEnvelope, OptimizerKpis, Predictions } from '@guestit/contracts';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { book, tableSeat } from '../optimizer/optimizer-setup';

// Block B21b contract tests: every answer of the predictions and optimizer
// KPI endpoints parses with its Zod schema and its status is declared in the
// OpenAPI document.

const doc = JSON.parse(readFileSync(require.resolve('@guestit/contracts/openapi.json'), 'utf8')) as {
  paths: Record<string, Record<string, { responses: Record<string, unknown> }>>;
};

let tdb: TestDatabase;
let app: INestApplication;
let r: Restaurant;

function check(res: request.Response, path: string, schema: z.ZodType): void {
  const declared = Object.keys(doc.paths[path]?.get?.responses ?? {});
  expect(declared, `GET ${path} declares ${res.status}`).toContain(String(res.status));
  const parsed = (res.status < 300 ? schema : ErrorEnvelope).safeParse(res.body);
  expect(parsed.success, `GET ${path} ${res.status}: ${JSON.stringify(res.body)}`).toBe(true);
}

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({
    url: tdb.appUrl,
    memberships: false,
    clock: new FakeClock(new Date('2026-09-24T10:00:00Z')),
  });
  r = await restaurant(app, 'pred-contract');
  await book(r, { date: '2026-09-28', time: '19:00', partySize: 4, seat: tableSeat(r.k1) });
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

describe('prediction and KPI endpoints match the contract', () => {
  it('predictions and optimizer KPIs, with their refusals', async () => {
    const predictions = '/orgs/{orgId}/locations/{locationId}/predictions';
    const kpis = '/orgs/{orgId}/locations/{locationId}/reports/optimizer';
    check(await r.admin.send('get', r.path('/predictions?date=2026-09-28')), predictions, Predictions);
    check(await r.admin.send('get', r.path('/predictions?date=2026-09-28&kind=demand')), predictions, Predictions);
    check(await r.admin.send('get', r.path('/predictions?date=nope')), predictions, Predictions);
    check(await r.admin.send('get', r.path('/reports/optimizer?from=2026-09-01&to=2026-09-30')), kpis, OptimizerKpis);
    check(await r.admin.send('get', r.path('/reports/optimizer?from=2026-09-30&to=2026-09-01')), kpis, OptimizerKpis);
  });
});
