import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import { ErrorEnvelope, ImportJob, ImportReport } from '@guestit/contracts';
import { createDatabase, type Database, memoryObjectStore } from '@guestit/backend';
import { Client } from 'pg';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { ImportCommitService } from '../../src/modules/import/import-commit.service';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { getJob, readyJob, seedResolutionGuests, sendCommit, sendResume, sendRollback } from './imports-setup';

// Block B25 — the commit, resume, rollback and report routes answer as the
// generated OpenAPI document says: every status is declared and every body
// parses with its schema (the CSV report with its declared media type).

type Operation = { responses: Record<string, { content?: Record<string, unknown> }> };
const doc = JSON.parse(readFileSync(require.resolve('@guestit/contracts/openapi.json'), 'utf8')) as {
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, unknown> };
};

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
let commits: ImportCommitService;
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
  commits = app.get(ImportCommitService);
  r = await restaurant(app, 'commit-contract');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  worker = createDatabase(tdb.appUrl, { maxConnections: 2 });
}, 180_000);

afterAll(async () => {
  await worker?.destroy();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('the commit routes match the contract (block B25)', () => {
  it('the document declares the routes and schemas', () => {
    for (const path of [`${BASE}/commit`, `${BASE}/resume`, `${BASE}/rollback`, `${BASE}/report`])
      expect(doc.paths[path], path).toBeDefined();
    for (const name of [
      'CommitImportRequest',
      'ResumeImportRequest',
      'RollbackImportRequest',
      'ImportReport',
      'ImportProgress',
      'ImportReconciliation',
      'ImportRollback',
    ]) {
      expect(doc.components.schemas[name], name).toBeDefined();
    }
    expect(Object.keys(doc.paths[`${BASE}/report`]!.get!.responses['200']!.content ?? {})).toEqual(
      expect.arrayContaining(['application/json', 'text/csv']),
    );
  });

  it('commit, resume, rollback and report answer as declared, errors included', async () => {
    const guests = await seedResolutionGuests(owner, r);
    const job = await readyJob({ db: worker, store, now: () => clock.now() }, r, guests);
    // Before the commit: resume and rollback are refused, the report is empty.
    check(await sendResume(r, job), 'post', `${BASE}/resume`, ImportJob);
    check(await sendRollback(r, job, 'Too early'), 'post', `${BASE}/rollback`, ImportJob);
    check(await sendRollback(r, job, ''), 'post', `${BASE}/rollback`, ImportJob);
    check(await sendCommit(r, { ...job, version: 999 }), 'post', `${BASE}/commit`, ImportJob);
    check(await sendCommit(r, job), 'post', `${BASE}/commit`, ImportJob);
    check(await sendCommit(r, job), 'post', `${BASE}/commit`, ImportJob);
    expect(await commits.runCommit(r.scope, job.id)).toBe('committed');
    const committed = await getJob(r, job.id);
    expect(ImportJob.parse(committed).reconciliation).not.toBeNull();
    const report = await r.admin.send('get', r.path(`/imports/${job.id}/report`));
    check(report, 'get', `${BASE}/report`, ImportReport);
    const csv = await r.admin.send('get', r.path(`/imports/${job.id}/report?format=csv`));
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toMatch(/^text\/csv/);
    check(
      await r.admin.send('get', r.path(`/imports/${job.id}/report?format=xml`)),
      'get',
      `${BASE}/report`,
      ImportReport,
    );
    check(await sendRollback(r, committed, 'Contract test'), 'post', `${BASE}/rollback`, ImportJob);
    expect(await commits.runRollback(r.scope, job.id)).toBe('rolled_back');
    check(await sendRollback(r, await getJob(r, job.id), 'Again'), 'post', `${BASE}/rollback`, ImportJob);
    // A second file with the same hash: 409 DUPLICATE_IMPORT is declared; a rolled-back one does not count.
    const again = await readyJob({ db: worker, store, now: () => clock.now() }, r, guests);
    check(await sendCommit(r, again), 'post', `${BASE}/commit`, ImportJob);
  });
});
