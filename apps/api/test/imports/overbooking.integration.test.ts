import type { INestApplication } from '@nestjs/common';
import { CapacitySettings, ErrorEnvelope, ImportOverbooking } from '@guestit/contracts';
import { createDatabase, type Database, memoryObjectStore } from '@guestit/backend';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { getJob, requestAnalysis, requestDryRun, runAnalysis, runDryRun, saveMapping, uploaded } from './imports-setup';

// FEAT-025 part 5 (DR-164 d; DR-103 c unchanged): the preview shows which services the import's
// new reservations take over their guest limit — informational, the commit is not refused.

let tdb: TestDatabase;
let app: INestApplication;
let worker: Database;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const store = memoryObjectStore();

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

async function serviceCap(r: Restaurant, serviceCap: number | null) {
  const current = CapacitySettings.parse((await r.admin.send('get', r.path('/capacity-settings'))).body);
  const { locationId: _l, ...body } = current;
  const res = await r.admin.send(
    'put',
    r.path('/capacity-settings'),
    { ...body, serviceCap },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

const CSV = Buffer.from(
  'Naam;Datum;Tijd;Personen\n' +
    'Fenna Bakker;14-10-2026;19:00;3\n' +
    'Joris Smit;14-10-2026;19:30;3\n' +
    'Mila de Wit;15-10-2026;19:00;2\n' +
    'Lunch Gast;16-10-2026;12:00;2\n',
);

describe('capacity overbooking in the preview', () => {
  it('names the services over their limit, counts what has no limit, and refuses before a dry run', async () => {
    const r = await restaurant(app, 'overbooking');
    await serviceCap(r, 4);
    const job = await requestAnalysis(r, await uploaded(r, 'list.csv', CSV));
    expect(await runAnalysis({ db: worker, store, ai: null }, r, job.id)).toBe('analyzed');
    const mapped = await saveMapping(r, await getJob(r, job.id), {
      mappings: [
        { sourceColumn: 'Naam', targetField: 'guest.name' },
        { sourceColumn: 'Datum', targetField: 'reservation.date' },
        { sourceColumn: 'Tijd', targetField: 'reservation.time' },
        { sourceColumn: 'Personen', targetField: 'reservation.partySize' },
      ],
    });
    const early = await r.admin.send('get', r.path(`/imports/${job.id}/overbooking`));
    expect([early.status, ErrorEnvelope.parse(early.body).error.code]).toEqual([409, 'IMPORT_STATUS']);

    await requestDryRun(r, mapped);
    expect(await runDryRun({ db: worker, store, now: () => clock.now() }, r, job.id)).toBe('validated');
    const res = await r.admin.send('get', r.path(`/imports/${job.id}/overbooking`));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const report = ImportOverbooking.parse(res.body);
    expect(report).toMatchObject({
      run: 1,
      servicesChecked: 2,
      overbookedServices: 1,
      guestsInOverbookedServices: 6,
      unlimited: 1,
    });
    expect(report.services).toEqual([
      expect.objectContaining({
        businessDate: '2026-10-14',
        serviceName: 'Diner',
        limit: 4,
        existing: 0,
        imported: 6,
        over: 2,
      }),
    ]);
    // Informational only (DR-103 c): the job stays ready to commit.
    expect((await getJob(r, job.id)).status).toBe('validated');
  });

  it('without a limit nothing is over; another restaurant’s import is not found', async () => {
    const r = await restaurant(app, 'overbooking-none');
    const other = await restaurant(app, 'overbooking-other');
    const job = await requestAnalysis(r, await uploaded(r, 'list.csv', CSV));
    await runAnalysis({ db: worker, store, ai: null }, r, job.id);
    const mapped = await saveMapping(r, await getJob(r, job.id), {
      mappings: [
        { sourceColumn: 'Naam', targetField: 'guest.name' },
        { sourceColumn: 'Datum', targetField: 'reservation.date' },
        { sourceColumn: 'Tijd', targetField: 'reservation.time' },
        { sourceColumn: 'Personen', targetField: 'reservation.partySize' },
      ],
    });
    await requestDryRun(r, mapped);
    await runDryRun({ db: worker, store, now: () => clock.now() }, r, job.id);
    const report = ImportOverbooking.parse((await r.admin.send('get', r.path(`/imports/${job.id}/overbooking`))).body);
    expect([report.overbookedServices, report.services]).toEqual([0, []]);
    expect(report.unlimited).toBe(4);
    expect((await other.admin.send('get', other.path(`/imports/${job.id}/overbooking`))).status).toBe(404);
  });
});
