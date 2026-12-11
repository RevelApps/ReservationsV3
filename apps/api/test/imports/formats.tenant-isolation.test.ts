import type { INestApplication } from '@nestjs/common';
import { ErrorEnvelope, ImportJob } from '@guestit/contracts';
import { memoryObjectStore } from '@guestit/backend';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { fixture } from './imports-setup';

// FEAT-025 part 4: a batch stays in its location — another restaurant cannot add a file to it,
// see its jobs, consent to its extraction or cancel it; row-level security hides it without a filter.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const store = memoryObjectStore();

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, imports: { store } });
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

function upload(r: Restaurant, bytes: Buffer, query: string) {
  return r.admin.send('post', r.path(`/imports?filename=x${query}`), bytes, {
    headers: { ...idempotency(), 'Content-Type': 'application/octet-stream' },
  });
}

describe('batches stay in their location', () => {
  it('B cannot join, read, consent to or cancel A’s batch; RLS hides it without a filter', async () => {
    const a = await restaurant(app, 'fmt-iso-a');
    const b = await restaurant(app, 'fmt-iso-b');
    const res = await upload(a, fixture('batch.zip'), '.zip');
    expect(res.status).toBe(201);
    const job = ImportJob.parse(res.body);
    const batchId = job.batch!.id;

    const join = await upload(b, Buffer.from('Naam\nA\n'), `.csv&batchId=${batchId}`);
    expect([join.status, ErrorEnvelope.parse(join.body).error.code]).toEqual([422, 'IMPORT_BATCH']);
    for (const ref of job.batch!.jobs) {
      expect((await b.admin.send('get', b.path(`/imports/${ref.id}`))).status).toBe(404);
      for (const action of ['extract', 'cancel']) {
        const sent = await b.admin.send(
          'post',
          b.path(`/imports/${ref.id}/${action}`),
          action === 'extract' ? { version: 0, consent: true } : { version: 0 },
          { headers: idempotency() },
        );
        expect(sent.status).toBe(404);
      }
    }

    const app_ = new Client({ connectionString: tdb.appUrl });
    await app_.connect();
    try {
      await app_.query('BEGIN');
      await app_.query(`SELECT set_config('app.organisation_id', $1, true)`, [b.scope.organisationId]);
      await app_.query(`SELECT set_config('app.location_id', $1, true)`, [b.scope.locationId]);
      expect((await app_.query('SELECT id FROM import_batch')).rows).toEqual([]);
      await app_.query('ROLLBACK');
    } finally {
      await app_.end();
    }
    const { rows } = await owner.query('SELECT location_id FROM import_batch WHERE id = $1', [batchId]);
    expect(rows).toEqual([{ location_id: a.scope.locationId }]);
  });
});
