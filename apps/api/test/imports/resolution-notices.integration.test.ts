import type { INestApplication } from '@nestjs/common';
import { ImportJob, type RowIssue } from '@guestit/contracts';
import { createDatabase, type Database, memoryObjectStore } from '@guestit/backend';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant } from '../capacity/capacity-setup';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import {
  exceptionsOf,
  getJob,
  requestAnalysis,
  requestDryRun,
  runAnalysis,
  runDryRun,
  saveMapping,
  sendResolve,
  uploaded,
} from './imports-setup';

// DR-194 (j), the second Codex round on import-complete, point 6: deciding a
// guest group recomputes the fill notices (not_filled) of its rows; the
// notices the parse gave (a second e-mail or phone the guest does not get,
// useAlternatives) stay. Invented data; the phone is a fixture number.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
const clock = new FakeClock(new Date('2026-12-20T10:00:00.000Z'));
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

describe('a decided guest group keeps the parse notices of its rows', () => {
  it('resolving an identity conflict as new keeps not_filled on the second e-mail', async () => {
    const r = await restaurant(app, 'codex2-6-notices');
    // The row's email points at Dirk, its phone at Eva: an identity conflict.
    for (const [name, email, phone] of [
      ['Dirk Visser', 'dirk@example.test', null],
      ['Eva Visser', null, '+31612345002'],
    ]) {
      await owner.query(`INSERT INTO guest (organisation_id, name, email, phone) VALUES ($1, $2, $3, $4)`, [
        r.scope.organisationId,
        name,
        email,
        phone,
      ]);
    }
    const file = [
      'Naam;E-mail;Telefoon;Zakelijk e-mail',
      'Dirk Nieuw;dirk@example.test;+31612345002;',
      // The same guest (the phone): it has its own email from row 1, so the second one does not reach it
      // (not_filled at the parse).
      'Dirk Nieuw;;+31612345002;kantoor@example.test',
    ].join('\n');
    const analysed = await requestAnalysis(r, await uploaded(r, 'file.csv', Buffer.from(file, 'utf8')));
    await runAnalysis({ ...deps(), ai: null }, r, analysed.id);
    const mapped = await saveMapping(r, await getJob(r, analysed.id), {
      mappings: [
        { sourceColumn: 'Naam', targetField: 'guest.name' },
        { sourceColumn: 'E-mail', targetField: 'guest.email' },
        { sourceColumn: 'Telefoon', targetField: 'guest.phone' },
        { sourceColumn: 'Zakelijk e-mail', targetField: 'guest.emailAlt' },
      ],
    });
    const requested = await requestDryRun(r, mapped);
    expect(await runDryRun(deps(), r, requested.id)).toBe('validated');
    const job = await getJob(r, requested.id);
    const stored = async () =>
      (
        await owner.query<{ issues: string[]; plan_json: { issues?: RowIssue[] } }>(
          `SELECT issues, plan_json FROM import_record WHERE import_job_id = $1 ORDER BY row_number`,
          [job.id],
        )
      ).rows[1]!;
    const parseNotice = { field: 'guest.emailAlt', code: 'not_filled' };
    expect((await stored()).plan_json.issues).toContainEqual(parseNotice);
    const conflict = (await exceptionsOf(r, job.id)).items.find((item) => item.cause === 'identity_conflict');
    expect(conflict?.group).toBeTruthy();

    const res = await sendResolve(r, job, [{ kind: 'identity', group: conflict!.group, resolution: 'new' }]);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const after = await stored();
    expect(after.plan_json.issues).toContainEqual(parseNotice);
    expect(after.issues).toContain('not_filled');
    expect(ImportJob.parse(res.body).preview?.notices).toContainEqual({ ...parseNotice, count: 1 });
  });
});
