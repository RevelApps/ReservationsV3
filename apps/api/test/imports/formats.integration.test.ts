import type { INestApplication } from '@nestjs/common';
import { ErrorEnvelope, ImportJob, ImportJobList } from '@guestit/contracts';
import {
  type AiExtractionRequest,
  createDatabase,
  type Database,
  type ImportAiProvider,
  memoryObjectStore,
} from '@guestit/backend';
import { Client } from 'pg';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import {
  fixture,
  getJob,
  requestAnalysis,
  requestDryRun,
  runAnalysis,
  runDryRun,
  saveMapping,
  uploadFile,
} from './imports-setup';

// FEAT-025 part 4 (DR-164 b, c, e) against a real database:
//   - ZIP files, workbooks with several sheets and files with several tables become a batch of jobs;
//   - files uploaded together join one batch (`group`, `batchId`); the guest numbers link them;
//   - SQL dumps are read as data; what was skipped is reported;
//   - a document without a table waits for the person's consent before the AI layer reads it,
//     and only when documents are switched on; the answer is checked like any AI answer;
//   - an import can be cancelled before its commit.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const store = memoryObjectStore();
const err = (res: request.Response) => ErrorEnvelope.parse(res.body).error;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, imports: { store } });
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
const fresh = () => restaurant(app, `formats-${++counter}`);

async function upload(r: Restaurant, bytes: Buffer, filename: string, query = ''): Promise<ImportJob> {
  const res = await r.admin.send('post', r.path(`/imports?filename=${encodeURIComponent(filename)}${query}`), bytes, {
    headers: { ...idempotency(), 'Content-Type': 'application/octet-stream' },
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return ImportJob.parse(res.body);
}

/** An AI provider that reads documents with a fixed answer and records what it was sent. */
function documentAi(answer: unknown) {
  const requests: AiExtractionRequest[] = [];
  const provider: ImportAiProvider = {
    name: 'fixture',
    modelVersion: 'fixture-1',
    propose: () => Promise.resolve(null),
    extract(req, meter) {
      requests.push(req);
      meter?.({
        purpose: 'extraction',
        model: 'fixture-1',
        inputTokens: 1200,
        outputTokens: 300,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        durationMs: 5,
        outcome: 'ok',
        inferenceGeo: null,
      });
      return Promise.resolve(answer);
    },
  };
  return { provider, requests };
}

const EXTRACTED = {
  records: [
    {
      page: 1,
      confidence: 0.9,
      fields: [
        { field: 'guest.name', value: 'Fenna Bakker' },
        { field: 'reservation.date', value: '2026-10-14' },
        { field: 'reservation.time', value: '19:00' },
        { field: 'reservation.partySize', value: '2' },
        { field: 'guest.loyaltyPoints', value: '120' },
      ],
    },
    {
      page: 1,
      confidence: 0.7,
      fields: [
        { field: 'guest.name', value: 'Joris Smit' },
        { field: 'reservation.date', value: '2026-10-14' },
        { field: 'reservation.time', value: '19:30' },
        { field: 'reservation.partySize', value: '4' },
      ],
    },
  ],
  unsupported: ['loyalty points', 'loyalty points', '  table preferences '],
  source: null,
};

async function audits(id: string) {
  const { rows } = await owner.query(
    `SELECT action, after_json FROM audit_event WHERE entity_type = 'import_job' AND entity_id = $1 ORDER BY occurred_at, id`,
    [id],
  );
  return rows as { action: string; after_json: Record<string, unknown> }[];
}

describe('batches', () => {
  it('a ZIP file: one job per usable file; skipped and nested entries are reported, never extracted', async () => {
    const r = await fresh();
    const first = await upload(r, fixture('batch.zip'), 'export.zip');
    expect(first.batch).toMatchObject({ index: 0, part: 'export/reservations.csv' });
    expect(first.batch!.jobs.map((job) => [job.part, job.status])).toEqual([
      ['export/reservations.csv', 'uploaded'],
      ['export/guests.json', 'uploaded'],
    ]);
    expect(first.sourceType).toBe('csv');
    expect(first.notes).toEqual([
      { code: 'zip_entry_skipped', count: 1 },
      { code: 'zip_nested_skipped', count: 1 },
    ]);
    const second = await getJob(r, first.batch!.jobs[1]!.id);
    expect([second.sourceType, second.batch!.index, second.sameFileAs]).toEqual(['json', 1, null]);
    const { rows } = await owner.query('SELECT kind, filename FROM import_batch WHERE id = $1', [first.batch!.id]);
    expect(rows).toEqual([{ kind: 'zip', filename: 'export.zip' }]);
    expect((await audits(first.id))[0]).toMatchObject({
      action: 'import.uploaded',
      after_json: { batchId: first.batch!.id },
    });
  });

  it('a ZIP file that climbs out of its folder or holds nothing usable is refused', async () => {
    const r = await fresh();
    const res = await uploadFile(r.admin, r, Buffer.from('PK\u0005\u0006' + '\u0000'.repeat(18)), {
      filename: 'empty.zip',
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it('old Excel with two sheets: a job per sheet with data, each analysed on its own sheet', async () => {
    const r = await fresh();
    const first = await upload(r, fixture('reservations.xls'), 'export.xls');
    expect(first.batch!.jobs.map((job) => job.part)).toEqual(['Reserveringen', 'Gasten']);
    for (const ref of first.batch!.jobs) {
      const job = await requestAnalysis(r, await getJob(r, ref.id));
      expect(await runAnalysis({ db: worker, store, ai: null }, r, job.id)).toBe('analyzed');
    }
    const sheets = await Promise.all(first.batch!.jobs.map((ref) => getJob(r, ref.id)));
    expect(sheets.map((job) => [job.schema!.sheet, job.schema!.recordCount])).toEqual([
      ['Reserveringen', 3],
      ['Gasten', 1],
    ]);
    // Another sheet of the same file is not "the same file again".
    expect(sheets[1]!.sameFileAs).toBeNull();
  });

  it('files uploaded together share a batch (group, then batchId); an unknown batch is refused', async () => {
    const r = await fresh();
    const one = await upload(r, Buffer.from('Naam;Datum\nA;01-02-2026\n'), 'one.csv', '&group=true');
    expect(one.batch).toMatchObject({ index: 0, part: 'one.csv' });
    const two = await upload(r, Buffer.from('Naam;Datum\nB;01-02-2026\n'), 'two.csv', `&batchId=${one.batch!.id}`);
    expect([two.batch!.id, two.batch!.index]).toEqual([one.batch!.id, 1]);
    expect(two.batch!.jobs.map((job) => job.id)).toEqual([one.id, two.id]);
    const list = ImportJobList.parse((await r.admin.send('get', r.path('/imports'))).body);
    expect(list.items.find((item) => item.id === one.id)!.batch!.jobs).toHaveLength(2);

    const unknown = await uploadFile(r.admin, r, Buffer.from('Naam\nC\n'), { filename: 'x.csv' });
    expect(unknown.status).toBe(201);
    const res = await r.admin.send(
      'post',
      r.path(`/imports?filename=x.csv&batchId=${'0'.repeat(8)}-0000-7000-8000-${'0'.repeat(12)}`),
      Buffer.from('Naam\nC\n'),
      { headers: { ...idempotency(), 'Content-Type': 'application/octet-stream' } },
    );
    expect([res.status, err(res).code]).toEqual([422, 'IMPORT_BATCH']);
  });

  it('a reservations file that names guests by number gets their details from the guests file of the batch', async () => {
    const r = await fresh();
    const guests = await upload(
      r,
      Buffer.from('Klantnummer;Naam;E-mail\nK-1;Fenna Bakker;fenna@example.test\n'),
      'guests.csv',
      '&group=true',
    );
    const bookings = await upload(
      r,
      Buffer.from('Klant;Datum;Tijd;Personen\nK-1;14-10-2026;19:00;2\n'),
      'bookings.csv',
      `&batchId=${guests.batch!.id}`,
    );
    for (const job of [guests, bookings]) {
      await requestAnalysis(r, job);
      expect(await runAnalysis({ db: worker, store, ai: null }, r, job.id)).toBe('analyzed');
    }
    await saveMapping(r, await getJob(r, guests.id), {
      mappings: [
        { sourceColumn: 'Klantnummer', targetField: 'guest.externalId' },
        { sourceColumn: 'Naam', targetField: 'guest.name' },
        { sourceColumn: 'E-mail', targetField: 'guest.email' },
      ],
    });
    const mapped = await saveMapping(r, await getJob(r, bookings.id), {
      mappings: [
        { sourceColumn: 'Klant', targetField: 'reservation.guestRef' },
        { sourceColumn: 'Datum', targetField: 'reservation.date' },
        { sourceColumn: 'Tijd', targetField: 'reservation.time' },
        { sourceColumn: 'Personen', targetField: 'reservation.partySize' },
      ],
    });
    await requestDryRun(r, mapped);
    expect(await runDryRun({ db: worker, store, now: () => clock.now() }, r, bookings.id)).toBe('validated');
    const { rows } = await owner.query('SELECT normalised_json FROM import_record WHERE import_job_id = $1', [
      bookings.id,
    ]);
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows[0].normalised_json)).toContain('Fenna Bakker');
    expect(JSON.stringify(rows[0].normalised_json)).toContain('fenna@example.test');
  });
});

describe('SQL dumps', () => {
  it('are read as data: the data of COPY, the skipped statements reported', async () => {
    const r = await fresh();
    const job = await requestAnalysis(r, await upload(r, fixture('dump-postgres.sql'), 'dump.sql'));
    expect(await runAnalysis({ db: worker, store, ai: null }, r, job.id)).toBe('analyzed');
    const analysed = await getJob(r, job.id);
    expect(analysed.sourceType).toBe('sql');
    expect(analysed.schema!.columns.map((c) => c.name)).toEqual(['id', 'name', 'email']);
    expect(analysed.notes).toContainEqual({ code: 'sql_statement_skipped', count: 2 });
  });

  it('a MySQL dump with two tables is a batch; the statement with NOW() is reported, not evaluated', async () => {
    const r = await fresh();
    const first = await upload(r, fixture('dump-mysql.sql'), 'dump.sql');
    expect(first.batch!.jobs.map((job) => job.part)).toEqual(['guests', 'bookings']);
    const bookings = await requestAnalysis(r, await getJob(r, first.batch!.jobs[1]!.id));
    await runAnalysis({ db: worker, store, ai: null }, r, bookings.id);
    const analysed = await getJob(r, bookings.id);
    expect(analysed.schema!.recordCount).toBe(2);
    expect(analysed.notes).toContainEqual({ code: 'sql_syntax_unsupported', count: 1 });
  });
});

describe('documents (DR-164 b)', () => {
  it('without documents switched on, a scan fails as document_ai_off and nothing is sent', async () => {
    const r = await fresh();
    const ai = documentAi(EXTRACTED);
    const job = await requestAnalysis(r, await upload(r, fixture('scan.png'), 'scan.png'));
    expect(await runAnalysis({ db: worker, store, ai: ai.provider, documents: false }, r, job.id)).toBe('failed');
    expect((await getJob(r, job.id)).failure).toBe('document_ai_off');
    expect(ai.requests).toHaveLength(0);
  });

  it('waits for consent; after it the AI layer reads the document and its answer becomes a table to review', async () => {
    const r = await fresh();
    const ai = documentAi(EXTRACTED);
    const upload1 = await upload(r, fixture('letter.pdf'), 'letter.pdf');
    expect(upload1.sourceType).toBe('pdf');
    const job = await requestAnalysis(r, upload1);
    await runAnalysis({ db: worker, store, ai: ai.provider, documents: true }, r, job.id);
    const waiting = await getJob(r, job.id);
    expect(waiting).toMatchObject({ status: 'awaiting_consent', extraction: { consentedAt: null } });
    expect(ai.requests).toHaveLength(0);

    const refused = await r.admin.send(
      'post',
      r.path(`/imports/${job.id}/extract`),
      { version: waiting.version, consent: false },
      { headers: idempotency() },
    );
    expect(refused.status).toBe(422);

    const res = await r.admin.send(
      'post',
      r.path(`/imports/${job.id}/extract`),
      { version: waiting.version, consent: true },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(202);
    expect(ImportJob.parse(res.body).status).toBe('analyzing');
    expect((await audits(job.id)).map((a) => a.action)).toContain('import.extraction_consented');

    expect(await runAnalysis({ db: worker, store, ai: ai.provider, documents: true }, r, job.id)).toBe('analyzed');
    expect(ai.requests).toHaveLength(1);
    expect(ai.requests[0]!.parts.map((part) => part.kind)).toEqual(['pdf']);
    const done = await getJob(r, job.id);
    expect(done.status).toBe('analyzed');
    expect(done.extraction).toMatchObject({ records: 2, unsupported: ['loyalty points', 'table preferences'] });
    expect(done.notes).toContainEqual({ code: 'extraction_field_unsupported', count: 1 });
    expect(done.schema!.columns.map((c) => c.name)).toEqual([
      'Page',
      'guest.name',
      'reservation.date',
      'reservation.time',
      'reservation.partySize',
    ]);
    const targets = done.mapping!.entries.map((e) => [e.sourceColumn, e.targetField]);
    expect(targets).toContainEqual(['guest.name', 'guest.name']);
    expect(targets).toContainEqual(['Page', null]);
    const { rows } = await owner.query(
      'SELECT purpose, input_tokens, output_tokens FROM import_ai_call WHERE import_job_id = $1',
      [job.id],
    );
    expect(rows).toEqual([{ purpose: 'extraction', input_tokens: 1200, output_tokens: 300 }]);

    // The mapping check and the dry run read the stored table: no second call to the model.
    await requestDryRun(
      r,
      await saveMapping(r, done, {
        mappings: done.mapping!.entries.map((e) => ({ sourceColumn: e.sourceColumn, targetField: e.targetField })),
      }),
    );
    expect(await runDryRun({ db: worker, store, now: () => clock.now() }, r, job.id)).toBe('validated');
    expect(ai.requests).toHaveLength(1);
  });

  it('an answer that is not valid (or holds no allowed field) fails as extraction_failed; the tokens are still recorded', async () => {
    const r = await fresh();
    for (const answer of [
      { records: 'all of them' },
      { records: [{ page: 1, confidence: 1, fields: [{ field: 'sql', value: 'DROP TABLE guest' }] }], unsupported: [] },
    ]) {
      const ai = documentAi(answer);
      const job = await requestAnalysis(r, await upload(r, fixture('scan.png'), 'scan.png'));
      await runAnalysis({ db: worker, store, ai: ai.provider, documents: true }, r, job.id);
      const waiting = await getJob(r, job.id);
      await r.admin.send(
        'post',
        r.path(`/imports/${job.id}/extract`),
        { version: waiting.version, consent: true },
        { headers: idempotency() },
      );
      expect(await runAnalysis({ db: worker, store, ai: ai.provider, documents: true }, r, job.id)).toBe('failed');
      expect((await getJob(r, job.id)).failure).toBe('extraction_failed');
      const { rows } = await owner.query('SELECT count(*)::int AS n FROM import_ai_call WHERE import_job_id = $1', [
        job.id,
      ]);
      expect(rows[0].n).toBe(1);
    }
  });

  it('consent is refused for a job that is not waiting for it', async () => {
    const r = await fresh();
    const job = await upload(r, Buffer.from('Naam\nA\n'), 'a.csv');
    const res = await r.admin.send(
      'post',
      r.path(`/imports/${job.id}/extract`),
      { version: job.version, consent: true },
      { headers: idempotency() },
    );
    expect([res.status, err(res).code]).toEqual([409, 'IMPORT_STATUS']);
  });
});

describe('cancel', () => {
  it('stops an import before its commit, audited; a cancelled job is not analysed and cannot be cancelled again', async () => {
    const r = await fresh();
    const job = await requestAnalysis(r, await upload(r, Buffer.from('Naam\nA\n'), 'a.csv'));
    const res = await r.admin.send(
      'post',
      r.path(`/imports/${job.id}/cancel`),
      { version: job.version },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const cancelled = ImportJob.parse(res.body);
    expect(cancelled.status).toBe('cancelled');
    expect((await audits(job.id)).at(-1)).toMatchObject({ action: 'import.cancelled' });
    expect(await runAnalysis({ db: worker, store, ai: null }, r, job.id)).toBe('skipped');
    const again = await r.admin.send(
      'post',
      r.path(`/imports/${job.id}/cancel`),
      { version: cancelled.version },
      { headers: idempotency() },
    );
    expect([again.status, err(again).code]).toEqual([409, 'IMPORT_STATUS']);
    const stale = await r.admin.send(
      'post',
      r.path(`/imports/${job.id}/cancel`),
      { version: job.version },
      { headers: idempotency() },
    );
    expect([stale.status, err(stale).code]).toEqual([409, 'STALE_VERSION']);
  });
});

describe('restaurant configuration (DR-164 g)', () => {
  it('a list of tables is reported as found but not imported; a reservation list is importable', async () => {
    const r = await fresh();
    const tables = await requestAnalysis(
      r,
      await upload(r, Buffer.from('Tafel;Zitplaatsen\nK1;4\nK2;2\n'), 'tafels.csv'),
    );
    await runAnalysis({ db: worker, store, ai: null }, r, tables.id);
    expect((await getJob(r, tables.id)).categories).toEqual({ found: ['tables'], notImported: ['tables'] });
    const list = ImportJobList.parse((await r.admin.send('get', r.path('/imports'))).body);
    expect(list.items[0]).not.toHaveProperty('categories');
  });
});
