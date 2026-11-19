import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import { ErrorEnvelope, ImportExceptions, ImportJob } from '@guestit/contracts';
import { createDatabase, type Database, memoryObjectStore } from '@guestit/backend';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import {
  fixture,
  getJob,
  requestAnalysis,
  RESOLUTION_MAPPING,
  runAnalysis,
  runDryRun,
  saveMapping,
  sendDryRun,
  sendResolve,
  uploaded,
} from './imports-setup';

// Block B24 — the dry-run routes answer as the generated OpenAPI document
// says: every status is declared and every body parses with its schema.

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
const BASE = '/orgs/{orgId}/locations/{locationId}/imports/{importId}';

function check(res: request.Response, method: string, path: string, schema: z.ZodType): void {
  const declared = doc.paths[path]?.[method]?.responses ?? {};
  expect(Object.keys(declared), `${method.toUpperCase()} ${path} declares ${res.status}`).toContain(String(res.status));
  const parsed = res.status >= 300 ? ErrorEnvelope.safeParse(res.body) : schema.safeParse(res.body);
  expect(parsed.success, JSON.stringify(res.body)).toBe(true);
}

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, imports: { store } });
  r = await restaurant(app, 'resolution-contract');
  worker = createDatabase(tdb.appUrl, { maxConnections: 2 });
}, 180_000);

afterAll(async () => {
  await worker?.destroy();
  await app?.close();
  await tdb?.stop();
});

describe('the dry-run routes match the contract', () => {
  it('the document declares the routes and schemas', () => {
    for (const path of [`${BASE}/dry-run`, `${BASE}/exceptions`, `${BASE}/resolve`])
      expect(doc.paths[path], path).toBeDefined();
    for (const name of ['DryRunImportRequest', 'ImportExceptions', 'ResolveImportRequest']) {
      expect(doc.components.schemas[name], name).toBeDefined();
    }
  });

  it('dry run, exceptions and resolve answer as declared, errors included', async () => {
    const analysed = await requestAnalysis(r, await uploaded(r, 'resolution.csv', fixture('resolution.csv')));
    await runAnalysis({ db: worker, store, ai: null }, r, analysed.id);
    let job = await getJob(r, analysed.id);
    check(await sendDryRun(r, job), 'post', `${BASE}/dry-run`, ImportJob);
    check(
      await r.admin.send('get', r.path(`/imports/${job.id}/exceptions`)),
      'get',
      `${BASE}/exceptions`,
      ImportExceptions,
    );
    job = await saveMapping(r, job, RESOLUTION_MAPPING);
    const queued = await sendDryRun(r, job, { occupancy: 'skip' });
    check(queued, 'post', `${BASE}/dry-run`, ImportJob);
    check(await sendDryRun(r, ImportJob.parse(queued.body)), 'post', `${BASE}/dry-run`, ImportJob);
    await runDryRun({ db: worker, store, now: () => clock.now() }, r, job.id);
    job = await getJob(r, job.id);
    expect(ImportJob.parse(job).preview).not.toBeNull();
    const exceptions = await r.admin.send('get', r.path(`/imports/${job.id}/exceptions?cause=ambiguous_time`));
    check(exceptions, 'get', `${BASE}/exceptions`, ImportExceptions);
    check(
      await r.admin.send('get', r.path(`/imports/${job.id}/exceptions?limit=0`)),
      'get',
      `${BASE}/exceptions`,
      ImportExceptions,
    );
    const item = ImportExceptions.parse(exceptions.body).items[0]!;
    check(
      await sendResolve(r, job, [{ kind: 'time', recordId: item.recordId, occurrence: 'first' }]),
      'post',
      `${BASE}/resolve`,
      ImportJob,
    );
    check(
      await sendResolve(r, job, [{ kind: 'time', recordId: item.recordId, occurrence: 'first' }]),
      'post',
      `${BASE}/resolve`,
      ImportJob,
    );
    check(await sendResolve(r, job, []), 'post', `${BASE}/resolve`, ImportJob);
  });
});
