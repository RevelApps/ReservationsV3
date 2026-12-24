import type { INestApplication } from '@nestjs/common';
import { createDatabase, type Database, memoryObjectStore } from '@guestit/backend';
import { ErrorEnvelope, ImportJob, ReservationType } from '@guestit/contracts';
import { Client } from 'pg';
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
  requestAnalysis,
  requestCommit,
  requestDryRun,
  runAnalysis,
  runDryRun,
  saveMapping,
  sendDryRun,
  sendRollback,
} from './imports-setup';

// FEAT-040 (DR-200): a printed Zenchef service list through the whole import,
// against a real database. The list is synthetic: Thursday 15 October 2026,
// five reservations and one row that closes tables. Checked: another file or a
// list that does not add up is refused before anything is stored; no AI call
// is made; the reservations get their table, stay, note and chosen type; the
// same list again adds nothing; a rollback cancels them.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
let commits: ImportCommitService;
let r: Restaurant;
let other: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const store = memoryObjectStore();
const LIST = 'zenchef-service-list.pdf';
const ai = fixtureAi(new Error('the list must not reach the AI layer'));
const deps = () => ({ db: worker, store, now: () => clock.now() });

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, imports: { store } });
  commits = app.get(ImportCommitService);
  r = await restaurant(app, 'service-list-a');
  other = await restaurant(app, 'service-list-b');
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

const upload = (bytes: Buffer, filename = LIST) =>
  r.admin.send('post', r.path(`/imports?filename=${filename}&serviceList=zenchef`), bytes, {
    headers: { ...idempotency(), 'Content-Type': 'application/octet-stream' },
  });

async function jobs(): Promise<number> {
  const { rows } = await owner.query('SELECT count(*)::int AS n FROM import_job');
  return rows[0].n;
}

async function reservations() {
  const { rows } = await owner.query<{
    time: string;
    party_size: number;
    minutes: number;
    note: string | null;
    type: string | null;
  }>(
    `SELECT to_char(start_at AT TIME ZONE 'Europe/Amsterdam', 'HH24:MI') AS time, party_size,
            duration_min AS minutes, note, reservation_type_id AS type
       FROM reservation WHERE location_id = $1 AND hidden_at IS NULL ORDER BY start_at, party_size`,
    [r.scope.locationId],
  );
  return rows;
}

async function addType(at: Restaurant, name: string): Promise<string> {
  const res = await at.admin.send(
    'post',
    at.path('/reservation-types'),
    { name, colour: '#a8761f', active: true, availability: { zoneIds: [], days: [] } },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return ReservationType.parse(res.body).id;
}

/** Upload, analysis and the reader's own mapping, as the screen does. */
async function mapped(): Promise<ImportJob> {
  const res = await upload(fixture(LIST));
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const job = await requestAnalysis(r, ImportJob.parse(res.body));
  await runAnalysis({ ...deps(), ai }, r, job.id);
  const analysed = await getJob(r, job.id);
  expect(analysed.status).toBe('analyzed');
  expect(analysed.schema?.serviceList).toMatchObject({ date: '2026-10-15', reservations: 5, guests: 15 });
  return saveMapping(r, analysed, {
    mappings: analysed.mapping!.entries.map(({ sourceColumn, targetField }) => ({ sourceColumn, targetField })),
    valueMappings: analysed.mapping!.valueMappings,
  });
}

describe('a printed Zenchef service list', () => {
  it('another file, or a list that does not add up, is refused before anything is stored', async () => {
    const before = await jobs();
    const wrong = Buffer.from(fixture(LIST).toString('latin1').replace('gasten : 16', 'gasten : 17'), 'latin1');
    for (const [bytes, code] of [
      [fixture('reservations.pdf'), 'IMPORT_NOT_SERVICE_LIST'],
      [fixture('letter.pdf'), 'IMPORT_NOT_SERVICE_LIST'],
      [fixture('resolution.csv'), 'IMPORT_NOT_SERVICE_LIST'],
      [wrong, 'IMPORT_SERVICE_LIST_TOTALS'],
    ] as const) {
      const res = await upload(bytes);
      expect(res.status, code).toBe(422);
      expect(ErrorEnvelope.parse(res.body).error.code).toBe(code);
    }
    expect(await jobs()).toBe(before);
  });

  it('imports with table, stay, note and type, without the AI; the same list again adds nothing; a rollback cancels it', async () => {
    const lunch = await addType(r, 'Vroeg');
    const dinner = await addType(r, 'Laat');
    const foreign = await addType(other, 'Elders');

    const job = await mapped();
    expect(ai.requests).toHaveLength(0);

    const refused = await sendDryRun(r, job, {
      types: { splitAt: '20:00', beforeTypeId: lunch, fromTypeId: foreign },
    });
    expect(refused.status).toBe(422);

    // A second run without `types` keeps the choice of the first.
    const first = await requestDryRun(r, job, {
      types: { splitAt: '20:00', beforeTypeId: lunch, fromTypeId: dinner },
    });
    expect(await runDryRun(deps(), r, first.id)).toBe('validated');
    const second = await requestDryRun(r, await getJob(r, job.id));
    expect(await runDryRun(deps(), r, second.id)).toBe('validated');
    const checked = await getJob(r, job.id);
    expect(checked.preview).toMatchObject({ ready: true, pending: 0, invalid: 0 });
    expect(checked.preview!.reservations.importable).toBe(5);

    const committing = await requestCommit(r, checked, {});
    expect(await commits.runCommit(r.scope, committing.id)).toBe('committed');
    const made = await reservations();
    expect(made.map((v) => [v.time, v.party_size, v.type])).toEqual([
      ['18:00', 2, lunch],
      ['19:00', 4, lunch],
      ['20:30', 3, dinner],
      ['20:30', 4, dinner],
      ['21:00', 2, dinner],
    ]);
    // K2 is booked again at 20:30: the stay of 19:00 ends 15 minutes (the turn time) before, and both keep the table.
    expect(made[1]!.minutes).toBe(75);
    expect(made.map((v) => v.note)).toEqual([
      null,
      'Gast: Graag een rustige tafel',
      'Let op: opmerking in Zenchef nalopen',
      'Tafels in Zenchef: S1, S2',
      'Tafel in Zenchef: Z9',
    ]);

    // The same day printed again: everything is already there.
    const again = await mapped();
    await requestDryRun(r, again);
    expect(await runDryRun(deps(), r, again.id)).toBe('validated');
    const repeat = await requestCommit(r, await getJob(r, again.id), { confirmDuplicate: true });
    expect(await commits.runCommit(r.scope, repeat.id)).toBe('committed');
    expect((await getJob(r, again.id)).commit?.reservations.created).toBe(0);
    expect(await reservations()).toHaveLength(5);

    const undo = await sendRollback(r, await getJob(r, job.id));
    expect(undo.status, JSON.stringify(undo.body)).toBe(202);
    expect(await commits.runRollback(r.scope, job.id)).toBe('rolled_back');
    // Undone means cancelled, as for every import: the rows stay for the audit.
    const { rows: left } = await owner.query('SELECT DISTINCT booking_status FROM reservation WHERE location_id = $1', [
      r.scope.locationId,
    ]);
    expect(left).toEqual([{ booking_status: 'cancelled' }]);
  });

  it('leaves live bookings alone, writes no message to a guest, and an undo cancels its own reservations only', async () => {
    r = await restaurant(app, 'service-list-live');
    // K2 at 20:30 is on the list too; this guest booked here, with an e-mail address and a confirmation.
    const book = async (time: string, seat: object, name: string) => {
      const res = await r.admin.send(
        'post',
        r.path('/reservations'),
        {
          date: '2026-10-15',
          time,
          partySize: 2,
          channel: 'counter',
          source: 'phone',
          guest: { name, email: `${name.toLowerCase()}@example.test`, phone: '+31612340003' },
          seat,
        },
        { headers: idempotency() },
      );
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      return res.body.reservation.id as string;
    };
    const live = [
      await book('20:30', { type: 'table', id: r.k2.id }, 'Live'),
      await book('18:00', { type: 'zone', id: r.kamer.id }, 'Zonder'),
    ];
    const at = [r.scope.locationId];
    const state = async () => ({
      reservations: (await owner.query('SELECT * FROM reservation WHERE id = ANY($1) ORDER BY id', [live])).rows,
      tables: (
        await owner.query(
          'SELECT * FROM table_assignment WHERE location_id = $1 AND reservation_id = ANY($2) ORDER BY id',
          [...at, live],
        )
      ).rows,
      messages: (await owner.query('SELECT * FROM notification WHERE location_id = $1 ORDER BY id', at)).rows,
      outbox: (await owner.query('SELECT count(*)::int AS n FROM email_outbox')).rows,
    });
    const before = await state();
    expect(before.reservations).toHaveLength(2);
    expect(before.tables).toHaveLength(1);
    expect(before.messages.length).toBeGreaterThan(0);

    const job = await mapped();
    await requestDryRun(r, job);
    expect(await runDryRun(deps(), r, job.id)).toBe('validated');
    const committing = await requestCommit(r, await getJob(r, job.id), {});
    expect(await commits.runCommit(r.scope, committing.id)).toBe('committed');
    const own = async (where: string) =>
      (
        await owner.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM reservation WHERE location_id = $1 AND source = 'import' AND ${where}`,
          at,
        )
      ).rows[0]!.n;
    expect(await own("booking_status = 'confirmed'")).toBe(5);
    expect(await state()).toEqual(before);

    expect((await sendRollback(r, await getJob(r, job.id))).status).toBe(202);
    expect(await commits.runRollback(r.scope, job.id)).toBe('rolled_back');
    expect(await own("booking_status = 'cancelled'")).toBe(5);
    expect(await state()).toEqual(before);
  });
});
