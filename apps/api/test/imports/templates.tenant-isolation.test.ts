import type { INestApplication } from '@nestjs/common';
import { ImportTemplateList } from '@guestit/contracts';
import { createDatabase, type Database, memoryObjectStore } from '@guestit/backend';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ImportCommitService } from '../../src/modules/import/import-commit.service';
import { restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import {
  fixture,
  getJob,
  readyJob,
  requestAnalysis,
  requestCommit,
  runAnalysis,
  seedResolutionGuests,
  uploaded,
} from './imports-setup';

// FEAT-027 part 3 (DR-178 h): a learned template never crosses organisations —
// not in the list, not by id, not in another organisation's analysis, not
// through row-level security when the filter is missing.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const store = memoryObjectStore();
const deps = () => ({ db: worker, store, now: () => clock.now() });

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

describe('templates stay in their organisation', () => {
  it('B neither lists, retires nor reuses A’s template; RLS hides it without a filter', async () => {
    const a = await restaurant(app, 'tpl-iso-a');
    const b = await restaurant(app, 'tpl-iso-b');
    const job = await readyJob(deps(), a, await seedResolutionGuests(owner, a));
    await requestCommit(a, job);
    expect(await app.get(ImportCommitService).runCommit(a.scope, job.id)).toBe('committed');
    const listOf = async (r: typeof a) =>
      ImportTemplateList.parse((await r.admin.send('get', r.path('/imports/templates'))).body).items;
    const [template] = await listOf(a);
    expect(template).toBeDefined();

    expect(await listOf(b)).toEqual([]);
    const retire = await b.admin.send(
      'post',
      b.path(`/imports/templates/${template!.id}/retire`),
      { rowVersion: template!.rowVersion },
      { headers: idempotency() },
    );
    expect(retire.status).toBe(404);
    // B's analysis of the same columns does not see A's template.
    const other = await requestAnalysis(b, await uploaded(b, 'resolution.csv', fixture('resolution.csv')));
    await runAnalysis({ ...deps(), ai: null }, b, other.id);
    expect((await getJob(b, other.id)).template).toBeNull();
    // A's own location still has it, active.
    expect((await listOf(a))[0]).toMatchObject({ status: 'active' });

    // Row-level security: with B's context and no filter, A's template is invisible.
    const app_ = new Client({ connectionString: tdb.appUrl });
    await app_.connect();
    try {
      await app_.query('BEGIN');
      await app_.query(`SELECT set_config('app.organisation_id', $1, true)`, [b.scope.organisationId]);
      const { rows } = await app_.query('SELECT id FROM import_template');
      expect(rows).toEqual([]);
      await app_.query('ROLLBACK');
    } finally {
      await app_.end();
    }
  });
});
