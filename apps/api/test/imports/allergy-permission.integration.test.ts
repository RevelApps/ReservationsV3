import type { INestApplication } from '@nestjs/common';
import { createDatabase, type Database, memoryObjectStore } from '@guestit/backend';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ImportCommitService } from '../../src/modules/import/import-commit.service';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import {
  getJob,
  requestAnalysis,
  requestCommit,
  requestDryRun,
  runAnalysis,
  runDryRun,
  saveMapping,
  uploaded,
} from './imports-setup';

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
let commits: ImportCommitService;
const clock = new FakeClock(new Date('2026-12-20T10:00:00.000Z'));
const store = memoryObjectStore();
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

/** Uploads an invented file, maps it as given (AI off) and runs the dry run. */
async function dryRun(r: Restaurant, file: string, mappings: [string, string][] | null, body: object = {}) {
  const analysed = await requestAnalysis(r, await uploaded(r, 'file.csv', Buffer.from(file, 'utf8')));
  await runAnalysis({ ...deps(), ai: null }, r, analysed.id);
  const proposed = await getJob(r, analysed.id);
  const mapped = await saveMapping(r, proposed, {
    mappings: mappings
      ? mappings.map(([sourceColumn, targetField]) => ({ sourceColumn, targetField }))
      : (proposed.mapping?.entries ?? []).map((e) => ({ sourceColumn: e.sourceColumn, targetField: e.targetField })),
    valueMappings: mappings ? [] : (proposed.mapping?.valueMappings ?? []),
  });
  const requested = await requestDryRun(r, mapped, body);
  expect(await runDryRun(deps(), r, requested.id)).toBe('validated');
  return { proposed, job: await getJob(r, requested.id) };
}

// Codex review of e960dd01, point 2 (DR-194): without the dry run's dietary
// permission, allergy and dietary values are left out when the file is read,
// so they are stored nowhere — not in import_record.normalised_json either.
// The rows are counted (dietary_skipped). Invented data.
const FILE = [
  'Naam;E-mail;Allergieën;Allergie notitie;Dieet',
  'Anna Test;anna@example.test;Pinda, Gluten;Ernstig allergisch;Veganistisch',
  'Bram Test;bram@example.test;;;',
].join('\n');
const MAPPINGS: [string, string][] = [
  ['Naam', 'guest.name'],
  ['E-mail', 'guest.email'],
  ['Allergieën', 'guest.allergens'],
  ['Allergie notitie', 'guest.allergyText'],
  ['Dieet', 'guest.dietary'],
];
const stored = async (jobId: string) =>
  (
    await owner.query<{ normalised_json: unknown; causes: string[] }>(
      'SELECT normalised_json, causes FROM import_record WHERE import_job_id = $1 ORDER BY row_number',
      [jobId],
    )
  ).rows;

describe('allergy and dietary values without the dietary permission', () => {
  it('are stored nowhere, not in the normalised rows; the rows are counted', async () => {
    const r = await restaurant(app, 'codex-2-allergy');
    const { job } = await dryRun(r, FILE, MAPPINGS);
    expect(job.preview?.causes).toContainEqual({ cause: 'dietary_skipped', count: 1 });
    const rows = await stored(job.id);
    expect(JSON.stringify(rows.map((row) => row.normalised_json))).not.toMatch(
      /pinda|peanuts|gluten|ernstig|veganistisch/i,
    );
    expect(rows[0]!.causes).toContain('dietary_skipped');
    await requestCommit(r, job);
    expect(await commits.runCommit(r.scope, job.id)).toBe('committed');
    const guests = await owner.query('SELECT notes FROM guest WHERE organisation_id = $1', [r.scope.organisationId]);
    expect(JSON.stringify(guests.rows)).not.toMatch(/ernstig|veganistisch/i);
    expect(
      (await owner.query('SELECT 1 FROM guest_allergy WHERE organisation_id = $1', [r.scope.organisationId])).rowCount,
    ).toBe(0);
    // Nowhere in the database either: the job (mapping, column summary), every column of its records, the
    // guests and the audit trail of the organisation.
    const everything = await owner.query<{ text: string }>(
      `SELECT to_jsonb(j)::text AS text FROM import_job j WHERE j.organisation_id = $1
       UNION ALL SELECT to_jsonb(x)::text FROM import_record x WHERE x.import_job_id = $2
       UNION ALL SELECT to_jsonb(g)::text FROM guest g WHERE g.organisation_id = $1
       UNION ALL SELECT to_jsonb(a)::text FROM audit_event a WHERE a.organisation_id = $1`,
      [r.scope.organisationId, job.id],
    );
    expect(everything.rows.length).toBeGreaterThan(3);
    expect(everything.rows.map((row) => row.text).join('\n')).not.toMatch(/pinda|peanuts|gluten|ernstig|veganistisch/i);
  });

  it('an allergy text over the limit without the permission is counted as dietary_skipped (Codex delta, point 4)', async () => {
    const r = await restaurant(app, 'codex-d4-long');
    const file = ['Naam;E-mail;Allergie notitie', `Cas Test;cas@example.test;${'x'.repeat(2001)}`].join('\n');
    const { job } = await dryRun(r, file, [
      ['Naam', 'guest.name'],
      ['E-mail', 'guest.email'],
      ['Allergie notitie', 'guest.allergyText'],
    ]);
    expect(job.preview?.causes).toContainEqual({ cause: 'dietary_skipped', count: 1 });
    const rows = await stored(job.id);
    expect(rows[0]!.causes).toContain('dietary_skipped');
  });

  it('with the permission they are read', async () => {
    const r = await restaurant(app, 'codex-2-allergy-ok');
    const { job } = await dryRun(r, FILE, MAPPINGS, { dietary: { lawfulBasis: 'consent' } });
    const rows = await stored(job.id);
    expect(rows[0]!.normalised_json).toMatchObject({ allergens: ['peanuts', 'gluten'], dietary: 'Veganistisch' });
  });
});
