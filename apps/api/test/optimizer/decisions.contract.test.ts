import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import {
  DecisionPage,
  ErrorEnvelope,
  Explanation,
  IgnoreRecommendationResult,
  RecommendationList,
} from '@guestit/contracts';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { wasteful } from './optimizer-setup';

// Block B20 contract tests, one per endpoint: every answer parses with its Zod
// schema and its status is declared in the OpenAPI document.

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
  const declared = Object.keys(doc.paths[`${base}${path}`]?.[method]?.responses ?? {});
  expect(declared, `${method} ${path} declares ${res.status}`).toContain(String(res.status));
  const parsed = (res.status < 300 ? schema : ErrorEnvelope).safeParse(res.body);
  expect(parsed.success, `${method} ${path} ${res.status}: ${JSON.stringify(res.body)}`).toBe(true);
}

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'decisions-contract');
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

describe('suggestion, explanation and decision-log endpoints match the contract', () => {
  it('suggestions, ignoring one, why this table and the decision log — with their refusals', async () => {
    const web = await wasteful(r, DATE, '19:00');
    const listed = await r.admin.send('get', r.path(`/assignments/recommendations?date=${DATE}`));
    check(listed, 'get', '/assignments/recommendations', RecommendationList);
    const bad = await r.admin.send('get', r.path('/assignments/recommendations?date=x'));
    expect(bad.status).toBe(422);
    check(bad, 'get', '/assignments/recommendations', RecommendationList);

    const service = RecommendationList.parse(listed.body).services[0]!;
    const suggestion = service.recommendations[0]!;
    const ignored = await r.admin.send(
      'post',
      r.path('/assignments/recommendations/ignore'),
      {
        planId: suggestion.planId,
        optimizerVersion: suggestion.optimizerVersion,
        date: DATE,
        serviceId: suggestion.serviceId,
        trigger: service.trigger?.kind ?? 'manual',
        moves: suggestion.moves.map((move) => ({
          reservationId: move.reservationId,
          reservationVersion: move.reservationVersion,
          toSeatId: move.to.id,
        })),
      },
      { headers: idempotency() },
    );
    check(ignored, 'post', '/assignments/recommendations/ignore', IgnoreRecommendationResult);
    const invalid = await r.admin.send(
      'post',
      r.path('/assignments/recommendations/ignore'),
      { moves: [] },
      {
        headers: idempotency(),
      },
    );
    expect(invalid.status).toBe(422);
    check(invalid, 'post', '/assignments/recommendations/ignore', IgnoreRecommendationResult);

    const explained = await r.admin.send('get', r.path(`/assignments/${web.assignment!.id}/explain`));
    check(explained, 'get', '/assignments/{assignmentId}/explain', Explanation);
    const unknown = await r.admin.send('get', r.path('/assignments/00000000-0000-4000-8000-000000000000/explain'));
    expect(unknown.status).toBe(404);
    check(unknown, 'get', '/assignments/{assignmentId}/explain', Explanation);

    const log = await r.admin.send('get', r.path('/optimizer/decisions?from=2026-09-01&to=2026-09-30'));
    check(log, 'get', '/optimizer/decisions', DecisionPage);
    const reversed = await r.admin.send('get', r.path('/optimizer/decisions?from=2026-09-30&to=2026-09-01'));
    expect(reversed.status).toBe(422);
    check(reversed, 'get', '/optimizer/decisions', DecisionPage);
  });
});
