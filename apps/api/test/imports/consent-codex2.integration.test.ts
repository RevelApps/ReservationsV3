import type { INestApplication } from '@nestjs/common';
import {
  consentOptOuts,
  createDatabase,
  type Database,
  memoryObjectStore,
  smsOptedOut,
  withTenantContext,
} from '@guestit/backend';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ImportCommitService } from '../../src/modules/import/import-commit.service';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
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
  sendRollback,
  uploaded,
} from './imports-setup';

// DR-194 (j), the second Codex round on import-complete: consent that must not
// outlive the person's decision. Invented data; the phone numbers are fixture
// numbers of the repository.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
let commits: ImportCommitService;
const clock = new FakeClock(new Date('2026-12-20T10:00:00.000Z'));
const store = memoryObjectStore();
const deps = () => ({ db: worker, store, now: () => clock.now() });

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

/** Uploads an invented file, maps it as given (AI off), runs the dry run and commits it. */
async function imported(r: Restaurant, file: string, mappings: [string, string][], commit: object = {}) {
  const analysed = await requestAnalysis(r, await uploaded(r, 'file.csv', Buffer.from(file, 'utf8')));
  await runAnalysis({ ...deps(), ai: null }, r, analysed.id);
  const mapped = await saveMapping(r, await getJob(r, analysed.id), {
    mappings: mappings.map(([sourceColumn, targetField]) => ({ sourceColumn, targetField })),
    valueMappings: [],
  });
  const requested = await requestDryRun(r, mapped);
  expect(await runDryRun(deps(), r, requested.id)).toBe('validated');
  const job = await getJob(r, requested.id);
  await requestCommit(r, job, commit);
  expect(await commits.runCommit(r.scope, job.id)).toBe('committed');
  return job;
}

/** A profile written as the migration owner, with one consent event. */
async function seeded(
  r: Restaurant,
  guest: { name: string; email?: string | null; phone?: string | null; archived?: boolean },
  event?: { kind: string; granted: boolean; source: string; at: string },
): Promise<string> {
  const { rows } = await owner.query<{ id: string }>(
    `INSERT INTO guest (organisation_id, name, email, phone, archived_at) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [
      r.scope.organisationId,
      guest.name,
      guest.email ?? null,
      guest.phone ?? null,
      guest.archived ? '2026-07-01T10:00:00Z' : null,
    ],
  );
  if (event) {
    await owner.query(
      `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [r.scope.organisationId, rows[0]!.id, event.kind, event.granted, event.source, event.at],
    );
  }
  return rows[0]!.id;
}

describe('finding 3: a rolled-back SMS yes on an archived profile', () => {
  it('no longer counts against an earlier opt-out of its number once the profile is archived', async () => {
    const r = await restaurant(app, 'codex2-3-rollback');
    const number = '+31612345002';
    // P1 opted out of marketing SMS in June (its profile was archived later; the no binds the number).
    await seeded(
      r,
      { name: 'Lies Oud', phone: number, archived: true },
      {
        kind: 'marketing_sms',
        granted: false,
        source: 'unsubscribe',
        at: '2026-06-01T10:00:00Z',
      },
    );
    // The import creates P2 with that number and a yes dated after the no: recorded.
    const job = await imported(
      r,
      ['Naam;E-mail;Telefoon;SMS;Datum SMS', 'Lies Nieuw;lies@example.test;+31612345002;ja;2026-08-01 10:00'].join(
        '\n',
      ),
      [
        ['Naam', 'guest.name'],
        ['E-mail', 'guest.email'],
        ['Telefoon', 'guest.phone'],
        ['SMS', 'guest.smsConsent'],
        ['Datum SMS', 'guest.smsConsentAt'],
      ],
    );
    const recorded = await owner.query(
      `SELECT 1 FROM consent_event WHERE import_job_id = $1 AND kind = 'marketing_sms' AND granted`,
      [job.id],
    );
    expect(recorded.rowCount).toBe(1);
    // A live P3 with the same number, as staff or a booking left it.
    const p3 = await seeded(r, { name: 'Lies Live', phone: number });

    // The rollback archives P2 (it was not changed since).
    expect((await sendRollback(r, await getJob(r, job.id), 'Wrong file')).status).toBe(202);
    expect(await commits.runRollback(r.scope, job.id)).toBe('rolled_back');
    expect((await getJob(r, job.id)).rollback).toMatchObject({ reverted: 1, skipped: 0 });
    const p2 = await owner.query<{ archived: boolean }>(
      `SELECT archived_at IS NOT NULL AS archived FROM guest WHERE organisation_id = $1 AND name = 'Lies Nieuw'`,
      [r.scope.organisationId],
    );
    expect(p2.rows).toEqual([{ archived: true }]);

    // The rolled-back yes no longer outranks the June no: the number stays opted out.
    const scope = { organisationId: r.scope.organisationId, locationId: r.scope.locationId };
    const optedOut = await withTenantContext(worker, scope, (trx) =>
      smsOptedOut(trx, r.scope.organisationId, number, p3, 'marketing_sms'),
    );
    expect(optedOut).toBe(true);
    const optOuts = await withTenantContext(worker, scope, (trx) =>
      consentOptOuts(trx, r.scope.organisationId, { emails: [], phones: [number] }),
    );
    expect(optOuts.phones.has(number)).toBe(true);
  });
});

// The lead, 2026-12-20 (DR-194 (j)): a rolled-back import neutralises its own grant. Its yes and its own
// withdrawal count in no organisation-wide decision, so importing the same file again gives the same consent.
describe('finding 3: a re-import after a rollback', () => {
  const FILE = ['Naam;E-mail;Telefoon;Nieuwsbrief;SMS', 'Mila Nieuw;mila@example.test;+31612345003;ja;ja'].join('\n');
  const MAPPINGS: [string, string][] = [
    ['Naam', 'guest.name'],
    ['E-mail', 'guest.email'],
    ['Telefoon', 'guest.phone'],
    ['Nieuwsbrief', 'guest.marketingConsent'],
    ['SMS', 'guest.smsConsent'],
  ];
  const grants = async (jobId: string) =>
    (
      await owner.query<{ kind: string }>(
        `SELECT kind FROM consent_event WHERE import_job_id = $1 AND granted ORDER BY kind`,
        [jobId],
      )
    ).rows.map((row) => row.kind);
  const rolledBack = async (r: Restaurant, jobId: string) => {
    clock.advance(3_600_000);
    expect((await sendRollback(r, await getJob(r, jobId), 'Wrong file')).status).toBe(202);
    expect(await commits.runRollback(r.scope, jobId)).toBe('rolled_back');
    clock.advance(3_600_000);
  };

  it('gives the same consent as the first import', async () => {
    const r = await restaurant(app, 'codex2-3-reimport');
    try {
      const first = await imported(r, FILE, MAPPINGS);
      expect(await grants(first.id)).toEqual(['marketing', 'marketing_sms']);
      await rolledBack(r, first.id);
      const again = await imported(r, FILE, MAPPINGS, { confirmDuplicate: true });
      expect(await grants(again.id)).toEqual(['marketing', 'marketing_sms']);
    } finally {
      clock.advance(-7_200_000);
    }
  });

  it('an opt-out of the guest between the rollback and the re-import wins', async () => {
    const r = await restaurant(app, 'codex2-3-reimport-optout');
    try {
      const first = await imported(r, FILE, MAPPINGS);
      await rolledBack(r, first.id);
      // The guest unsubscribes through the link of an earlier e-mail (the archived profile): after the rollback.
      await owner.query(
        `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at)
         SELECT organisation_id, id, 'marketing', false, 'unsubscribe', $2 FROM guest
          WHERE organisation_id = $1 AND name = 'Mila Nieuw'`,
        [r.scope.organisationId, clock.now()],
      );
      const again = await imported(r, FILE, MAPPINGS, { confirmDuplicate: true });
      expect(await grants(again.id)).toEqual(['marketing_sms']);
    } finally {
      clock.advance(-7_200_000);
    }
  });
});
