import type { INestApplication } from '@nestjs/common';
import { createDatabase, type Database, memoryObjectStore } from '@guestit/backend';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant } from '../capacity/capacity-setup';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { ImportCommitService } from '../../src/modules/import/import-commit.service';
import {
  fixtureAi,
  getJob,
  requestAnalysis,
  requestCommit,
  requestDryRun,
  runAnalysis,
  runDryRun,
  saveMapping,
  uploaded,
} from './imports-setup';

// Codex review of 609fae2b, point 4: a template learned from an import whose
// value is still held for the person never learns the hold. Invented data.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
let commits: ImportCommitService;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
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

const FILE = [
  'Datum;Tijd;Personen;Naam;E-mail;Status',
  '14-10-2026;19:00;2;Anna Test;anna.tpl@example.test;Bevestigd',
  '14-10-2026;19:30;4;Bram Test;bram.tpl@example.test;Cancelled',
].join('\n');

const AI = {
  mappings: [
    { sourceColumn: 'Datum', targetField: 'reservation.date', confidence: 0.97 },
    { sourceColumn: 'Tijd', targetField: 'reservation.time', confidence: 0.97 },
    { sourceColumn: 'Personen', targetField: 'reservation.partySize', confidence: 0.95 },
    { sourceColumn: 'Naam', targetField: 'guest.name', confidence: 0.95 },
    { sourceColumn: 'E-mail', targetField: 'guest.email', confidence: 0.95 },
    { sourceColumn: 'Status', targetField: 'reservation.status', confidence: 0.95 },
  ],
  valueMappings: [
    { sourceColumn: 'Status', sourceValue: 'Bevestigd', targetValue: 'confirmed', confidence: 0.95 },
    // A flip of a canonical status: held for the person, never learned.
    { sourceColumn: 'Status', sourceValue: 'Cancelled', targetValue: 'confirmed', confidence: 0.95 },
  ],
};

describe('a template never learns a value held for the person (DR-178 i)', () => {
  it('committed with the hold still open: the template has the real value mapping only', async () => {
    const r = await restaurant(app, 'ai-value-hold-template');
    const analysis = await requestAnalysis(r, await uploaded(r, 'statussen.csv', Buffer.from(FILE, 'utf8')));
    expect(await runAnalysis({ ...deps(), ai: fixtureAi(AI) }, r, analysis.id)).toBe('analyzed');
    const proposed = await getJob(r, analysis.id);
    const kept = await saveMapping(r, proposed, {
      mappings: proposed.mapping!.entries.map((e) => ({ sourceColumn: e.sourceColumn, targetField: e.targetField })),
      valueMappings: proposed.mapping!.valueMappings,
    });
    const held = await owner.query<{ values: string }>(
      'SELECT value_mappings_json::text AS values FROM import_mapping WHERE import_job_id = $1',
      [kept.id],
    );
    expect(held.rows.map((row) => row.values).join()).toContain('"?"');
    // Codex review of 8fe13c48, point 2: the audit counts the real value mapping only, not the hold.
    const audit = await owner.query<{ count: number }>(
      `SELECT (after_json->>'valueMappings')::int AS count FROM audit_event
        WHERE action = 'import.mapped' AND entity_id = $1`,
      [kept.id],
    );
    expect(audit.rows.map((row) => row.count)).toEqual([1]);
    const dry = await requestDryRun(r, kept, {});
    expect(await runDryRun(deps(), r, dry.id)).toBe('validated');
    const previewed = await getJob(r, dry.id);
    expect(previewed.preview?.unmappedValues).toEqual([{ field: 'reservation.status', value: 'Cancelled', count: 1 }]);
    await requestCommit(r, previewed);
    expect(await commits.runCommit(r.scope, previewed.id)).toBe('committed');
    const { rows } = await owner.query<{ values: string }>(
      'SELECT value_mappings_json::text AS values FROM import_template WHERE learned_from_job_id = $1',
      [previewed.id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.values).toContain('Bevestigd');
    expect(rows[0]!.values).not.toContain('"?"');
    expect(rows[0]!.values).not.toContain('Cancelled');
  }, 60_000);
});
