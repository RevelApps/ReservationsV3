import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import { ErrorEnvelope, ImportJob, ImportJobList } from '@guestit/contracts';
import { createDatabase, type Database, memoryObjectStore, simulatedImportAi } from '@guestit/backend';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { fixture, runAnalysis, uploadFile } from './imports-setup';

// Block B23 — the import routes answer as the generated OpenAPI document
// says: every status is declared and every body parses with its contract schema.

type Operation = { responses: Record<string, unknown> };
const doc = JSON.parse(readFileSync(require.resolve('@guestit/contracts/openapi.json'), 'utf8')) as {
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, unknown> };
};

let tdb: TestDatabase;
let app: INestApplication;
let worker: Database;
let r: Restaurant;
const store = memoryObjectStore();
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const BASE = '/orgs/{orgId}/locations/{locationId}/imports';

function check(res: request.Response, method: string, path: string, schema: z.ZodType): void {
  const declared = doc.paths[path]?.[method]?.responses ?? {};
  expect(Object.keys(declared), `${method.toUpperCase()} ${path} declares ${res.status}`).toContain(String(res.status));
  const parsed = res.status >= 300 ? ErrorEnvelope.safeParse(res.body) : schema.safeParse(res.body);
  expect(parsed.success, JSON.stringify(res.body)).toBe(true);
}

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, imports: { store } });
  r = await restaurant(app, 'imports-contract');
  worker = createDatabase(tdb.appUrl, { maxConnections: 2 });
}, 180_000);

afterAll(async () => {
  await worker?.destroy();
  await app?.close();
  await tdb?.stop();
});

describe('the import routes match the contract', () => {
  it('the document declares the routes and schemas', () => {
    for (const path of [BASE, `${BASE}/{importId}`, `${BASE}/{importId}/analyze`, `${BASE}/{importId}/map`]) {
      expect(doc.paths[path], path).toBeDefined();
    }
    for (const name of ['ImportJob', 'ImportJobList', 'AnalyzeImportRequest', 'MapImportRequest']) {
      expect(doc.components.schemas[name], name).toBeDefined();
    }
  });

  it('upload, list, get, analyze and map answer as declared, errors included', async () => {
    const up = await uploadFile(r.admin, r, fixture('reservations-semicolon.csv'));
    check(up, 'post', BASE, ImportJob);
    const job = ImportJob.parse(up.body);
    check(await uploadFile(r.admin, r, fixture('old-format.xls')), 'post', BASE, ImportJob);
    check(await r.admin.send('get', r.path('/imports')), 'get', BASE, ImportJobList);
    check(await r.admin.send('get', r.path(`/imports/${job.id}`)), 'get', `${BASE}/{importId}`, ImportJob);
    const analyze = await r.admin.send(
      'post',
      r.path(`/imports/${job.id}/analyze`),
      { version: job.version },
      { headers: idempotency() },
    );
    check(analyze, 'post', `${BASE}/{importId}/analyze`, ImportJob);
    const busy = await r.admin.send(
      'post',
      r.path(`/imports/${job.id}/analyze`),
      { version: job.version + 1 },
      { headers: idempotency() },
    );
    check(busy, 'post', `${BASE}/{importId}/analyze`, ImportJob);
    await runAnalysis({ db: worker, store, ai: simulatedImportAi() }, r, job.id);
    const analysed = await r.admin.send('get', r.path(`/imports/${job.id}`));
    check(analysed, 'get', `${BASE}/{importId}`, ImportJob);
    const current = ImportJob.parse(analysed.body);
    const mapped = await r.admin.send(
      'post',
      r.path(`/imports/${job.id}/map`),
      { version: current.version, mappings: [{ sourceColumn: 'Naam', targetField: 'guest.name' }] },
      { headers: idempotency() },
    );
    check(mapped, 'post', `${BASE}/{importId}/map`, ImportJob);
    const invalid = await r.admin.send(
      'post',
      r.path(`/imports/${job.id}/map`),
      { version: current.version + 1, mappings: [{ sourceColumn: 'Naam', targetField: 'guest.secret' }] },
      { headers: idempotency() },
    );
    check(invalid, 'post', `${BASE}/{importId}/map`, ImportJob);
  });
});
