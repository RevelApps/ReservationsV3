import type { INestApplication } from '@nestjs/common';
import { createDatabase, type Database, memoryObjectStore } from '@guestit/backend';
import { ErrorEnvelope, ImportJob, ImportReport, ReservationType } from '@guestit/contracts';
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
async function mapped(bytes: Buffer = fixture(LIST)): Promise<ImportJob> {
  const res = await upload(bytes);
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

/** The list with other words printed on it; the first of each is replaced, by as many characters. */
const printed = (...changes: [string, string][]) =>
  Buffer.from(
    changes.reduce((text, [from, to]) => {
      expect(text, from).toContain(from);
      expect(to, from).toHaveLength(from.length);
      return text.replace(from, to);
    }, fixture(LIST).toString('latin1')),
    'latin1',
  );
const checkedRun = async (job: ImportJob): Promise<ImportJob> => {
  await requestDryRun(r, job);
  expect(await runDryRun(deps(), r, job.id)).toBe('validated');
  return getJob(r, job.id);
};
const load = async (job: ImportJob, batchSize?: number): Promise<ImportJob> => {
  const committing = await requestCommit(r, job, { confirmDuplicate: true });
  expect(await commits.runCommit(r.scope, committing.id, { batchSize })).toBe('committed');
  return getJob(r, job.id);
};
const report = async (job: ImportJob): Promise<ImportReport> => {
  const res = await r.admin.send('get', r.path(`/imports/${job.id}/report`));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return ImportReport.parse(res.body);
};

describe('a printed Zenchef service list', () => {
  it('another file, or a list that does not add up, is refused before anything is stored', async () => {
    const before = await jobs();
    const wrong = Buffer.from(fixture(LIST).toString('latin1').replace('gasten : 16', 'gasten : 17'), 'latin1');
    for (const [bytes, code] of [
      [fixture('reservations.pdf'), 'IMPORT_NOT_SERVICE_LIST'],
      [fixture('letter.pdf'), 'IMPORT_NOT_SERVICE_LIST'],
      [fixture('resolution.csv'), 'IMPORT_NOT_SERVICE_LIST'],
      [wrong, 'IMPORT_SERVICE_LIST_TOTALS'],
      // 83-5: another layout is not a wrong total.
      [printed(['2026-10-01 10:00', '01 okt 2026 10u0']), 'IMPORT_SERVICE_LIST_LAYOUT'],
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

  it('83-1: an undo says which reservations stay, and the list again never doubles them', async () => {
    r = await restaurant(app, 'service-list-undo');
    const first = await load(await checkedRun(await mapped()));
    expect(first.commit?.reservations.created).toBe(5);
    const at = async (time: string) =>
      (
        await owner.query<{ id: string; version: number }>(
          `SELECT id, version FROM reservation WHERE location_id = $1 AND booking_status = 'confirmed'
              AND to_char(start_at AT TIME ZONE 'Europe/Amsterdam', 'HH24:MI') = $2`,
          [r.scope.locationId, time],
        )
      ).rows;
    // Staff change one booking and cancel another one after the import.
    const [changed] = await at('19:00');
    const [cancelled] = await at('21:00');
    const patch = await r.admin.send(
      'patch',
      r.path(`/reservations/${changed!.id}`),
      { version: changed!.version, patch: { note: 'Belt nog terug' } },
      { headers: idempotency() },
    );
    expect(patch.status, JSON.stringify(patch.body)).toBe(200);
    const cancel = await r.admin.send(
      'post',
      r.path(`/reservations/${cancelled!.id}/cancel`),
      { version: cancelled!.version },
      { headers: idempotency() },
    );
    expect(cancel.status, JSON.stringify(cancel.body)).toBe(200);

    expect((await sendRollback(r, first)).status).toBe(202);
    expect(await commits.runRollback(r.scope, first.id)).toBe('rolled_back');
    const kept = (await report(first)).rows.filter((row) => row.kept);
    expect(kept.map((row) => row.booking)).toEqual([
      { date: '2026-10-15', time: '19:00', partySize: 4, name: 'Joris Smit' },
    ]);
    const live = async () =>
      (
        await owner.query<{ time: string; n: number }>(
          `SELECT to_char(start_at AT TIME ZONE 'Europe/Amsterdam', 'HH24:MI') AS time, count(*)::int AS n
             FROM reservation WHERE location_id = $1 AND booking_status = 'confirmed' GROUP BY 1 ORDER BY 1`,
          [r.scope.locationId],
        )
      ).rows;
    expect(await live()).toEqual([{ time: '19:00', n: 1 }]);

    // Loaded again: what was undone comes back, what stayed is not doubled, what staff cancelled stays cancelled.
    // One row per batch: what stayed is known in every batch, not only in the first.
    const again = await load(await checkedRun(await mapped()), 1);
    expect(again.commit?.reservations.created).toBe(3);
    expect((await report(again)).rows.map((row) => [row.booking?.time, row.code])).toEqual([
      ['19:00', 'already_imported'],
      ['21:00', 'already_imported'],
    ]);
    expect(await live()).toEqual([
      { time: '18:00', n: 1 },
      { time: '19:00', n: 1 },
      { time: '20:30', n: 2 },
    ]);
  });

  it('83-2: another status is asked, and an unreadable phone never drops a guest', async () => {
    r = await restaurant(app, 'service-list-words');
    const words = printed(['Bevestigd', 'Geweigerd'], ['+31612340005', '+99912340005']);
    const job = await checkedRun(await mapped(words));
    expect(job.preview).toMatchObject({
      invalid: 1,
      unmappedValues: [{ field: 'reservation.status', value: 'Geweigerd', count: 1 }],
      notices: [{ field: 'guest.phone', code: 'ignored_value', count: 1 }],
    });
    // Before anything is loaded, the screen can name the reservation (83-3).
    const row = {
      issues: [{ field: 'reservation.status', code: 'unmapped_value' }],
      booking: { date: '2026-10-15', time: '18:00', partySize: 2, name: 'Fenna Bakker' },
      kept: false,
    };
    expect((await report(job)).rows).toEqual([expect.objectContaining({ ...row, result: null })]);

    // Staff leave it out: that reservation is missing, and the report still says which one.
    const without = await load(job);
    expect(without.commit?.reservations.created).toBe(4);
    expect((await report(without)).rows).toEqual([
      expect.objectContaining({ ...row, result: 'error', code: 'invalid' }),
    ]);
    const bram = await owner.query<{ guest_phone: string | null; note: string }>(
      "SELECT guest_phone, note FROM reservation WHERE location_id = $1 AND guest_name = 'Bram Kok'",
      [r.scope.locationId],
    );
    expect(bram.rows).toEqual([
      { guest_phone: null, note: 'Tafel in Zenchef: Z9 | Telefoon in Zenchef: +99912340005' },
    ]);

    // Staff say what the word means: the same list again brings the missing one only.
    const answered = await mapped(words);
    const told = await saveMapping(r, answered, {
      mappings: answered.mapping!.entries.map(({ sourceColumn, targetField }) => ({ sourceColumn, targetField })),
      valueMappings: [{ sourceColumn: 'Status', sourceValue: 'Geweigerd', targetValue: 'request' }],
    });
    const both = await load(await checkedRun(told));
    expect(both.commit?.reservations.created).toBe(1);
    const fenna = await owner.query<{ booking_status: string }>(
      "SELECT booking_status FROM reservation WHERE location_id = $1 AND guest_name = 'Fenna Bakker'",
      [r.scope.locationId],
    );
    expect(fenna.rows).toEqual([{ booking_status: 'request' }]);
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
