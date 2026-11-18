import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import { ErrorEnvelope, LocationReport, OrganisationReport } from '@guestit/contracts';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { book, tableSeat } from '../optimizer/optimizer-setup';

// Block B21a contract tests: every answer of the two report endpoints parses
// with its Zod schema and its status is declared in the OpenAPI document.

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
  r = await restaurant(app, 'reports-contract');
  await book(r, { date: '2026-09-28', time: '19:00', partySize: 4, seat: tableSeat(r.k1) });
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

describe('report endpoints match the contract', () => {
  it('the location report and the cross-location report, with their refusals', async () => {
    const location = '/orgs/{orgId}/locations/{locationId}/reports/summary';
    const organisation = '/orgs/{orgId}/reports/summary';
    check(
      await r.admin.send('get', r.path('/reports/summary?from=2026-09-01&to=2026-09-30')),
      location,
      LocationReport,
    );
    check(
      await r.admin.send('get', r.path('/reports/summary?from=2026-09-30&to=2026-09-01')),
      location,
      LocationReport,
    );
    const org = `/orgs/${r.scope.organisationId}/reports/summary`;
    check(await r.admin.send('get', `${org}?from=2026-09-01&to=2026-09-30`), organisation, OrganisationReport);
    check(await r.admin.send('get', `${org}?from=x&to=2026-09-30`), organisation, OrganisationReport);
  });
});
