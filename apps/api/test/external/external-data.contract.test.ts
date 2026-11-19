import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import { CreatedAdminOrganisation, ErrorEnvelope, ExternalLinkList, ExternalRecordList } from '@guestit/contracts';
import { Client } from 'pg';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { externalEnv, platformAdmin, send } from './external-setup';

// Block B34 — the console's external data payloads match the generated
// OpenAPI document: every status a route answers is declared, and every body
// parses with its contract schema (T5: these tests are re-pointed at the real
// provider's sandbox once DR-02 is verified).

type Operation = { responses: Record<string, unknown> };
const doc = JSON.parse(readFileSync(require.resolve('@guestit/contracts/openapi.json'), 'utf8')) as {
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, { properties?: Record<string, unknown>; required?: string[] }> };
};

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let restore: () => void;
const clock = new FakeClock();

function check(res: request.Response, method: string, path: string, schema: z.ZodType): void {
  const declared = doc.paths[path]?.[method]?.responses ?? {};
  expect(Object.keys(declared), `${method.toUpperCase()} ${path} declares ${res.status}`).toContain(String(res.status));
  const parsed = res.status >= 300 ? ErrorEnvelope.safeParse(res.body) : schema.safeParse(res.body);
  expect(parsed.success, JSON.stringify(res.body)).toBe(true);
}

beforeAll(async () => {
  restore = externalEnv(true);
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  restore();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('external restaurant data matches the contract', () => {
  it('the document declares the schemas and the Location read-only fields', () => {
    for (const name of ['ExternalRecordList', 'ExternalSyncStatus', 'CreateOrganisationFromExternalRequest']) {
      expect(doc.components.schemas[name], name).toBeDefined();
    }
    expect(doc.components.schemas.ExternalLink?.required).toContain('sync');
    expect(doc.components.schemas.Location?.required).toEqual(
      expect.arrayContaining(['vatNumber', 'cocNumber', 'externallyOwned']),
    );
  });

  it('every answer of the console routes is declared and parses', async () => {
    const admin = await platformAdmin(app, owner, clock);
    check(
      await send(admin.browser, 'get', '/admin/external-records?q=anker'),
      'get',
      '/admin/external-records',
      ExternalRecordList,
    );
    check(
      await send(admin.browser, 'get', '/admin/external-records?q=a'),
      'get',
      '/admin/external-records',
      ExternalRecordList,
    );
    const body = {
      externalRestaurantId: 'SIM-1002',
      slug: 'anker-contract',
      publicSlug: 'anker-contract',
      timezone: 'Europe/Amsterdam',
      ownerEmail: 'anker-contract@test.invalid',
    };
    const path = '/admin/organisations/from-external';
    check(await send(admin.browser, 'post', path, body), 'post', path, CreatedAdminOrganisation);
    check(
      await send(admin.browser, 'post', path, { ...body, slug: 'x2', publicSlug: 'x2' }),
      'post',
      path,
      CreatedAdminOrganisation,
    );
    check(
      await send(admin.browser, 'post', path, { ...body, externalRestaurantId: 'NOPE' }),
      'post',
      path,
      CreatedAdminOrganisation,
    );
    check(await send(admin.browser, 'get', '/admin/external-links'), 'get', '/admin/external-links', ExternalLinkList);
  });
});
