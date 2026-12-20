import type { INestApplication } from '@nestjs/common';
import { createDatabase, type Database, memoryObjectStore } from '@guestit/backend';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant } from '../capacity/capacity-setup';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import {
  fixtureAi,
  getJob,
  requestAnalysis,
  requestDryRun,
  runAnalysis,
  runDryRun,
  saveMapping,
  uploaded,
} from './imports-setup';

// Register DR-178 (i), Codex review of 47f3fb14: an AI value mapping onto a
// value the field does not allow is dropped, and its source value waits for a
// person — also when that source value happens to be a canonical value
// ("Confirmed"). The whole path: analysis → mapping (kept as proposed) →
// normalise → preview. Invented data.

let tdb: TestDatabase;
let app: INestApplication;
let worker: Database;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const store = memoryObjectStore();
const deps = () => ({ db: worker, store, now: () => clock.now() });

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, imports: { store } });
  worker = createDatabase(tdb.appUrl, { maxConnections: 2 });
}, 180_000);

afterAll(async () => {
  await worker?.destroy();
  await app?.close();
  await tdb?.stop();
});

const FILE = [
  'Datum;Tijd;Personen;Naam;E-mail;Status',
  '14-10-2026;19:00;2;Anna Test;anna.hold@example.test;Bevestigd',
  '14-10-2026;19:30;4;Bram Test;bram.hold@example.test;Confirmed',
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
    // Not an allowed status: dropped; "Confirmed" must wait for the person, not pass as a canonical value.
    { sourceColumn: 'Status', sourceValue: 'Confirmed', targetValue: 'paid_in_full', confidence: 0.95 },
  ],
};

describe('a rejected AI value mapping holds its source value for the person (DR-178 i)', () => {
  it('the canonical-looking value waits through mapping, normalising and the preview, until a person maps it', async () => {
    const r = await restaurant(app, 'ai-value-hold');
    const analysis = await requestAnalysis(r, await uploaded(r, 'statussen.csv', Buffer.from(FILE, 'utf8')));
    expect(await runAnalysis({ ...deps(), ai: fixtureAi(AI) }, r, analysis.id)).toBe('analyzed');
    const proposed = await getJob(r, analysis.id);
    expect(proposed.ai).toMatchObject({ outcome: 'proposed' });
    // The person sees only real value mappings; the column says a value waits.
    expect(proposed.mapping!.valueMappings).toEqual([
      { sourceColumn: 'Status', sourceValue: 'Bevestigd', targetValue: 'confirmed' },
    ]);
    const status = proposed.mapping!.entries.find((entry) => entry.sourceColumn === 'Status')!;
    expect(status.issues).toContain('unmapped_value');

    // The person keeps the proposal as it is: the value still waits in the preview.
    const kept = await saveMapping(r, proposed, {
      mappings: proposed.mapping!.entries.map((e) => ({ sourceColumn: e.sourceColumn, targetField: e.targetField })),
      valueMappings: proposed.mapping!.valueMappings,
    });
    const first = await requestDryRun(r, kept, {});
    expect(await runDryRun(deps(), r, first.id)).toBe('validated');
    const previewed = await getJob(r, first.id);
    expect(previewed.preview?.unmappedValues).toEqual([{ field: 'reservation.status', value: 'Confirmed', count: 1 }]);

    // The person maps it: then it is read.
    const decided = await saveMapping(r, previewed, {
      mappings: proposed.mapping!.entries.map((e) => ({ sourceColumn: e.sourceColumn, targetField: e.targetField })),
      valueMappings: [
        ...proposed.mapping!.valueMappings,
        { sourceColumn: 'Status', sourceValue: 'Confirmed', targetValue: 'confirmed' },
      ],
    });
    const second = await requestDryRun(r, decided, {});
    expect(await runDryRun(deps(), r, second.id)).toBe('validated');
    expect((await getJob(r, second.id)).preview?.unmappedValues).toEqual([]);
  });
});
