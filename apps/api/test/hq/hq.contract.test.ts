import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import { ErrorEnvelope, HqDay, HqWeek, PublicLocation, SiblingLinks } from '@guestit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp, TestCaptcha } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';

// Block B22c contract tests, one per endpoint: every answer parses with its Zod
// schema and its status is declared in the OpenAPI document.

const doc = JSON.parse(readFileSync(require.resolve('@guestit/contracts/openapi.json'), 'utf8')) as {
  paths: Record<string, Record<string, { responses: Record<string, unknown> }>>;
};

let tdb: TestDatabase;
let app: INestApplication;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));

function check(res: request.Response, method: string, template: string, schema: z.ZodType): void {
  const declared = Object.keys(doc.paths[template]?.[method]?.responses ?? {});
  expect(declared, `${method} ${template} declares ${res.status}`).toContain(String(res.status));
  if (res.status === 204) return;
  const parsed = (res.status < 300 ? schema : ErrorEnvelope).safeParse(res.body);
  expect(parsed.success, `${method} ${template} ${res.status}: ${JSON.stringify(res.body)}`).toBe(true);
}

const O = '/orgs/{orgId}';
const org = (suffix: string) => `/orgs/${r.scope.organisationId}${suffix}`;

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, captcha: new TestCaptcha() });
  r = await restaurant(app, 'hq-contract');
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

describe('HQ endpoints match the contract', () => {
  it('the day list and the week strip', async () => {
    check(await r.admin.send('get', org('/reservations?businessDate=2026-09-28')), 'get', `${O}/reservations`, HqDay);
    check(await r.admin.send('get', org('/reservations?businessDate=x')), 'get', `${O}/reservations`, HqDay); // 422
    check(
      await request(app.getHttpServer()).get(org('/reservations?businessDate=2026-09-28')),
      'get',
      `${O}/reservations`,
      HqDay,
    ); // 401
    check(
      await r.admin.send('get', org('/reservations/week?from=2026-09-28')),
      'get',
      `${O}/reservations/week`,
      HqWeek,
    );
    check(await r.admin.send('get', org('/reservations/week')), 'get', `${O}/reservations/week`, HqWeek); // 422
  });

  it('the sibling links', async () => {
    const T = `${O}/sibling-links`;
    const put = (body: object) => r.admin.send('put', org('/sibling-links'), body, { headers: idempotency() });
    check(await r.admin.send('get', org('/sibling-links')), 'get', T, SiblingLinks);
    check(await put({ enabled: false, hidden: [], version: 0 }), 'put', T, SiblingLinks);
    check(await put({ enabled: true, hidden: [], version: 0 }), 'put', T, SiblingLinks); // 409
    check(await put({ enabled: true, hidden: [r.k1.id], version: 1 }), 'put', T, SiblingLinks); // 422
    check(
      await r.admin.send('put', org('/sibling-links'), { enabled: true, hidden: [], version: 1 }),
      'put',
      T,
      SiblingLinks,
    ); // 400
  });

  it('the public booking page carries the siblings', async () => {
    check(
      await request(app.getHttpServer()).get('/public/book/pub-hq-contract'),
      'get',
      '/public/book/{slug}',
      PublicLocation,
    );
  });
});
