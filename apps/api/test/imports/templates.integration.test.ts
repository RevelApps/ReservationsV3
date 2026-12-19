import type { INestApplication } from '@nestjs/common';
import { ErrorEnvelope, type ImportJob, ImportTemplate, ImportTemplateList } from '@guestit/contracts';
import { createDatabase, type Database, learnTemplate, memoryObjectStore, withTenantContext } from '@guestit/backend';
import { Client } from 'pg';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ImportCommitService } from '../../src/modules/import/import-commit.service';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import {
  fixture,
  fixtureAi,
  getJob,
  readyJob,
  requestAnalysis,
  requestCommit,
  runAnalysis,
  seedResolutionGuests,
  sendRollback,
  uploaded,
} from './imports-setup';

// FEAT-027 part 3 (DR-178 e, h): learning templates against a real database.
//   - a committed import teaches its mapping as a template of the organisation;
//   - the same columns again reuse it without any AI call (outcome `template`);
//   - a changed structure reuses the known columns and asks the AI layer for the rest;
//   - a different mapping for the same structure is a new version; the old one retires;
//   - a rollback unlearns; a person can retire a template; both audited.
// Isolation across organisations: templates.tenant-isolation.test.ts.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
let commits: ImportCommitService;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const store = memoryObjectStore();
const err = (res: request.Response) => ErrorEnvelope.parse(res.body).error;
const deps = () => ({ db: worker, store, now: () => clock.now() });

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, imports: { store } });
  commits = app.get(ImportCommitService);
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

let counter = 0;
/** A restaurant whose first import of fixtures/resolution.csv is committed (the mapping is learned). */
async function learned() {
  counter += 1;
  const r = await restaurant(app, `templates-${counter}`);
  const guests = await seedResolutionGuests(owner, r);
  const job = await readyJob(deps(), r, guests);
  await requestCommit(r, job);
  expect(await commits.runCommit(r.scope, job.id)).toBe('committed');
  return { r, job: await getJob(r, job.id) };
}

async function templates(r: Restaurant) {
  const res = await r.admin.send('get', r.path('/imports/templates'));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return ImportTemplateList.parse(res.body).items;
}

/** Upload and analyse `bytes` with an AI that records every request. */
async function analyseWith(r: Restaurant, bytes: Buffer, answer: unknown = null) {
  const ai = fixtureAi(answer);
  const job = await requestAnalysis(r, await uploaded(r, 'resolution.csv', bytes));
  expect(await runAnalysis({ ...deps(), ai }, r, job.id)).toBe('analyzed');
  return { job: await getJob(r, job.id), requests: ai.requests };
}

const withColumn = (name: string, value: string) => {
  const lines = fixture('resolution.csv').toString('utf8').trimEnd().split('\n');
  return Buffer.from(lines.map((line, i) => `${line};${i === 0 ? name : value}`).join('\n') + '\n');
};

describe('learning on commit', () => {
  it('a committed import becomes a template: column names and fields only, audited', async () => {
    const { r, job } = await learned();
    const items = await templates(r);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ version: 1, status: 'active', uses: 0, columns: 10, mappedColumns: 10 });
    expect(items[0]!.entries.find((e) => e.sourceColumn === 'Naam')?.targetField).toBe('guest.name');
    const { rows } = await owner.query(
      `SELECT t.entries_json::text AS entries, t.value_mappings_json::text AS values, a.action
         FROM import_template t JOIN audit_event a ON a.entity_id = t.id WHERE t.learned_from_job_id = $1`,
      [job.id],
    );
    expect(rows.map((row) => row.action)).toEqual(['import.template_learned']);
    // No guest data: not a name, an email address or a phone number from the file.
    expect(rows[0].entries + rows[0].values).not.toMatch(/Anna|example\.test|0612|06 12/);
  });
});

describe('reuse in the analysis', () => {
  it('the same columns reuse the template without any AI call; outcome template; every column from the template', async () => {
    const { r } = await learned();
    const { job, requests } = await analyseWith(r, fixture('resolution.csv'), new Error('must not be called'));
    expect(requests).toHaveLength(0);
    expect(job.ai).toMatchObject({ outcome: 'template', usage: { calls: 0 } });
    expect(job.template).toMatchObject({ match: 'exact', version: 1, matchedColumns: 10, totalColumns: 10 });
    expect(job.mapping).toMatchObject({ origin: 'template', missing: [] });
    expect(job.mapping!.entries.every((entry) => entry.origin === 'template')).toBe(true);
    expect(job.mapping!.valueMappings).toContainEqual({
      sourceColumn: 'Status',
      sourceValue: 'Bevestigd',
      targetValue: 'confirmed',
    });
    expect((await templates(r))[0]).toMatchObject({ uses: 1 });
  });

  it('a changed structure: the known columns from the template, the new column from the AI layer (masked request)', async () => {
    const { r } = await learned();
    const { job, requests } = await analyseWith(
      r,
      withColumn('Bron', 'web'),
      (request: { columns: { name: string }[] }) => ({
        mappings: request.columns
          .map((c) => ({
            sourceColumn: c.name,
            // The AI suggests something else for a known column: the approved template wins.
            targetField: c.name === 'Naam' ? 'guest.firstName' : c.name === 'Bron' ? 'reservation.source' : null,
            confidence: 0.9,
          }))
          .filter((m) => m.targetField),
        unmapped: [],
        valueMappings: [],
      }),
    );
    expect(requests).toHaveLength(1);
    expect(job.template).toMatchObject({ match: 'partial', matchedColumns: 10, totalColumns: 11 });
    const entry = (name: string) => job.mapping!.entries.find((e) => e.sourceColumn === name)!;
    expect(entry('Naam')).toMatchObject({ targetField: 'guest.name', origin: 'template' });
    expect(entry('Bron')).toMatchObject({ targetField: 'reservation.source', origin: 'ai' });
  });

  it('a changed structure without the AI layer: the new column waits for the person (to review)', async () => {
    const { r } = await learned();
    const job = await requestAnalysis(r, await uploaded(r, 'resolution.csv', withColumn('Bron', 'web')));
    await runAnalysis({ ...deps(), ai: null }, r, job.id);
    const done = await getJob(r, job.id);
    expect(done.ai.outcome).toBe('off');
    expect(done.mapping!.entries.find((e) => e.sourceColumn === 'Bron')).toMatchObject({
      targetField: null,
      level: 'low',
    });
  });

  it('a template proposal the person keeps stays marked as template when the mapping is saved', async () => {
    const { r } = await learned();
    const { job } = await analyseWith(r, fixture('resolution.csv'));
    // The person no longer imports the table column; the other columns are kept as proposed.
    const res = await r.admin.send(
      'post',
      r.path(`/imports/${job.id}/map`),
      {
        version: job.version,
        mappings: job.mapping!.entries.map((e) => ({
          sourceColumn: e.sourceColumn,
          targetField: e.sourceColumn === 'Tafel' ? null : e.targetField,
        })),
        valueMappings: job.mapping!.valueMappings,
      },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const saved = (res.body as ImportJob).mapping!;
    expect(saved.origin).toBe('manual');
    expect(saved.entries.find((e) => e.sourceColumn === 'Naam')!.origin).toBe('template');
    expect(saved.entries.find((e) => e.sourceColumn === 'Tafel')!.origin).toBe('manual');
  });

  it('learning again: the same mapping changes nothing; a different one is the next version and the old one retires', async () => {
    const { r, job } = await learned();
    const scope = { organisationId: r.scope.organisationId, locationId: r.scope.locationId! };
    const learn = () => withTenantContext(worker, scope, (trx) => learnTemplate(trx, scope, job.id, clock.now()));
    expect(await learn()).toEqual({ learned: false, reason: 'unchanged' });
    // The stored template differs from the job's mapping now (as if an earlier commit mapped 'Tafel' elsewhere).
    await owner.query(
      `UPDATE import_template SET entries_json = jsonb_set(entries_json, '{8,targetField}', 'null')
        WHERE learned_from_job_id = $1`,
      [job.id],
    );
    const again = await learn();
    expect(again).toMatchObject({ learned: true, version: 2 });
    const items = await templates(r);
    expect(items.map((t) => [t.version, t.status])).toEqual([
      [2, 'active'],
      [1, 'retired'],
    ]);
  });
});

describe('unlearning', () => {
  it('a rollback retires the template its import taught; the next analysis uses no template', async () => {
    const { r, job } = await learned();
    const res = await sendRollback(r, job);
    expect(res.status, JSON.stringify(res.body)).toBe(202);
    expect(await commits.runRollback(r.scope, job.id)).toBe('rolled_back');
    expect((await templates(r))[0]).toMatchObject({ status: 'retired' });
    const { job: next } = await analyseWith(r, fixture('resolution.csv'));
    expect(next.template).toBeNull();
    const { rows } = await owner.query(
      `SELECT after_json FROM audit_event WHERE action = 'import.template_retired' AND organisation_id = $1`,
      [r.scope.organisationId],
    );
    expect(rows[0].after_json).toMatchObject({ cause: 'rollback' });
  });

  it('a person retires a template (version-checked, audited); twice is a conflict; an unknown id is 404', async () => {
    const { r } = await learned();
    const [template] = await templates(r);
    const retire = (rowVersion: number, id = template!.id) =>
      r.admin.send('post', r.path(`/imports/templates/${id}/retire`), { rowVersion }, { headers: idempotency() });
    expect(err(await retire(template!.rowVersion + 1)).code).toBe('STALE_VERSION');
    const done = await retire(template!.rowVersion);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(ImportTemplate.parse(done.body)).toMatchObject({ status: 'retired', rowVersion: template!.rowVersion + 1 });
    expect(err(await retire(template!.rowVersion + 1)).code).toBe('IMPORT_TEMPLATE_RETIRED');
    expect((await retire(0, '00000000-0000-7000-8000-000000000000')).status).toBe(404);
    const { job } = await analyseWith(r, fixture('resolution.csv'));
    expect(job.template).toBeNull();
  });
});
