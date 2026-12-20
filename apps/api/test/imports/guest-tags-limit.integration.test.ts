import type { INestApplication } from '@nestjs/common';
import { createDatabase, type Database, memoryObjectStore } from '@guestit/backend';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ImportCommitService } from '../../src/modules/import/import-commit.service';
import { restaurant } from '../capacity/capacity-setup';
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

// DR-189, review 2026-12-19: a guest holds at most 50 tags (guest_tags_check).
// The commit of a fill keeps the profile's tags and the file's first ones up to
// 50, as the dry run says (notice not_filled for guest.tags), instead of failing
// the row. Invented data only.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
let commits: ImportCommitService;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const store = memoryObjectStore();
const deps = () => ({ db: worker, store, now: () => clock.now() });
const tagsOf = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`);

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

describe('the import never takes a guest past 50 tags (DR-189 review)', () => {
  it('a fill keeps the profile tags and the first new ones up to 50; the dry run marks the rest', async () => {
    const r = await restaurant(app, 'tag-limit');
    await owner.query(
      `INSERT INTO guest (organisation_id, name, email, tags) VALUES ($1, 'Ivo Ivens', 'ivo@example.test', $2)`,
      [r.scope.organisationId, tagsOf(48, 'old')],
    );
    const file = ['Name;Email;Tags', `Ivo Ivens;ivo@example.test;${tagsOf(5, 'new').join(',')}`].join('\n');
    const job0 = await requestAnalysis(r, await uploaded(r, 'tags.csv', Buffer.from(file, 'utf8')));
    await runAnalysis({ ...deps(), ai: null }, r, job0.id);
    const mapped = await saveMapping(r, await getJob(r, job0.id), {
      mappings: [
        { sourceColumn: 'Name', targetField: 'guest.name' },
        { sourceColumn: 'Email', targetField: 'guest.email' },
        { sourceColumn: 'Tags', targetField: 'guest.tags' },
      ],
    } as never);
    const requested = await requestDryRun(r, mapped);
    expect(await runDryRun(deps(), r, requested.id)).toBe('validated');
    const job = await getJob(r, requested.id);
    expect(job.preview).toMatchObject({ invalid: 0 });
    expect(job.preview?.notices).toContainEqual(expect.objectContaining({ field: 'guest.tags', code: 'not_filled' }));
    await requestCommit(r, job);
    expect(await commits.runCommit(r.scope, job.id)).toBe('committed');
    const { rows } = await owner.query<{ tags: string[] }>(
      `SELECT tags FROM guest WHERE organisation_id = $1 AND email = 'ivo@example.test'`,
      [r.scope.organisationId],
    );
    expect(rows[0]!.tags).toEqual([...tagsOf(48, 'old'), 'new1', 'new2']);
    expect((await getJob(r, job.id)).commit).toMatchObject({ failed: 0, guests: { updated: 1 } });
  });
});
