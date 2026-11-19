import type { INestApplication } from '@nestjs/common';
import { createDatabase, type Database, memoryObjectStore } from '@guestit/backend';
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ImportCommitService } from '../../src/modules/import/import-commit.service';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { FakeClock, startTestApp } from '../support/test-app';
import { dbmate, startTestDatabase, withServerLock, type TestDatabase } from '../support/test-database';
import { getJob, readyJob, requestCommit, seedResolutionGuests } from './imports-setup';

// Block B25: migration 20261211090000_import_commit (MIGRATION-STANDARD.md).
//   - its checks hold: a commit run only in a commit state, a rollback reason
//     with every rollback, the reservation source `import`, an archived guest
//     out of the live email key;
//   - its down step is reversible while nothing was written: a job that was
//     only started goes back to its preview, and the migration applies again;
//   - once reservations were imported the down step refuses (the old source
//     check rejects them) and changes nothing: it never deletes data.

const VERSION = '20261211090000';
// Migrations added after this one (block B26 added an index) step down first and come back after,
// as in the other migration tests: the down step tested here is always this migration's own.
const LATER = readdirSync(resolve(__dirname, '../../../../db/migrations')).filter(
  (f) => f.endsWith('.sql') && f.slice(0, 14) > VERSION,
).length;
const laterDown = () => {
  for (let step = 0; step < LATER; step++) dbmate(tdb.migrationUrl, 'rollback');
};

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
let commits: ImportCommitService;
let r: Restaurant;
let guests: Awaited<ReturnType<typeof seedResolutionGuests>>;
const store = memoryObjectStore();
const clock = new FakeClock(new Date('2026-09-24T10:00:00Z'));
const deps = () => ({ db: worker, store, now: () => clock.now() });

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, imports: { store } });
  commits = app.get(ImportCommitService);
  r = await restaurant(app, 'commit-migration');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  worker = createDatabase(tdb.appUrl, { maxConnections: 2 });
  guests = await seedResolutionGuests(owner, r);
}, 180_000);

afterAll(async () => {
  await worker?.destroy();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

const applied = async () =>
  (await owner.query<{ version: string }>('SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1'))
    .rows[0]!.version;
const isApplied = async () =>
  (await owner.query('SELECT 1 FROM schema_migrations WHERE version = $1', [VERSION])).rowCount === 1;
const exists = async (table: string) =>
  (await owner.query<{ t: string | null }>('SELECT to_regclass($1)::text AS t', [table])).rows[0]!.t !== null;

describe('migration 20261211090000_import_commit (block B25)', () => {
  it('its checks hold', async () => {
    const job = await readyJob(deps(), r, guests);
    await expect(owner.query(`UPDATE import_job SET commit_run = 1 WHERE id = $1`, [job.id])).rejects.toThrow(
      /import_job_commit_run_check/,
    );
    await expect(
      owner.query(`UPDATE import_job SET rollback_started_at = now() WHERE id = $1`, [job.id]),
    ).rejects.toThrow(/import_job_rollback_check/);
    // An archived guest leaves the live email key: a new profile may take the address.
    await owner.query(
      `UPDATE guest SET archived_at = now() WHERE organisation_id = $1 AND email = 'anna@example.test'`,
      [r.scope.organisationId],
    );
    const { rows } = await owner.query<{ id: string }>(
      `INSERT INTO guest (organisation_id, name, email) VALUES ($1, 'Anna (nieuw)', 'anna@example.test') RETURNING id`,
      [r.scope.organisationId],
    );
    expect(rows).toHaveLength(1);
    // Two live profiles with one address are still refused.
    await expect(
      owner.query(`INSERT INTO guest (organisation_id, name, email) VALUES ($1, 'Anna 3', 'anna@example.test')`, [
        r.scope.organisationId,
      ]),
    ).rejects.toThrow(/guest_live_email_key/);
    // Put the fixture back as it was for the next tests.
    await owner.query(`DELETE FROM guest WHERE id = $1`, [rows[0]!.id]);
    await owner.query(
      `UPDATE guest SET archived_at = NULL WHERE organisation_id = $1 AND email = 'anna@example.test'`,
      [r.scope.organisationId],
    );
  });

  it('steps down while nothing was written: a started job goes back to its preview; then applies again', async () => {
    const job = await readyJob(deps(), r, guests);
    expect((await requestCommit(r, job)).status).toBe('committing');
    expect(await isApplied()).toBe(true);
    await withServerLock(laterDown);
    expect(await applied()).toBe(VERSION);
    await withServerLock(() => dbmate(tdb.migrationUrl, 'rollback'));
    expect(await isApplied()).toBe(false);
    expect(await exists('provenance')).toBe(false);
    const { rows } = await owner.query(`SELECT status FROM import_job WHERE id = $1`, [job.id]);
    expect(rows[0].status).toBe('validated');
    await withServerLock(() => dbmate(tdb.migrationUrl, 'up'));
    expect(await isApplied()).toBe(true);
    expect(await exists('provenance')).toBe(true);
    expect((await getJob(r, job.id)).status).toBe('validated');
  }, 120_000);

  it('once reservations were imported the down step refuses and changes nothing', async () => {
    const job = await readyJob(deps(), r, guests);
    const started = await getJob(r, job.id);
    // The job of the previous test still has the same file: confirm the duplicate.
    await requestCommit(r, started, { confirmDuplicate: true });
    expect(await commits.runCommit(r.scope, job.id)).toBe('committed');
    const before = await owner.query(`SELECT count(*)::int AS n FROM provenance WHERE import_job_id = $1`, [job.id]);
    expect(before.rows[0].n).toBeGreaterThan(0);
    await withServerLock(laterDown);
    expect(await applied()).toBe(VERSION);
    await expect(withServerLock(() => dbmate(tdb.migrationUrl, 'rollback'))).rejects.toThrow(
      /reservation_source_check/,
    );
    expect(await applied()).toBe(VERSION);
    await withServerLock(() => dbmate(tdb.migrationUrl, 'up'));
    const after = await owner.query(`SELECT count(*)::int AS n FROM provenance WHERE import_job_id = $1`, [job.id]);
    expect(after.rows[0].n).toBe(before.rows[0].n);
    expect((await getJob(r, job.id)).status).toBe('committed');
  }, 120_000);
});
