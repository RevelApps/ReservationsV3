import type { INestApplication } from '@nestjs/common';
import { createDatabase, type Database, memoryObjectStore } from '@guestit/backend';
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
  uploaded,
} from './imports-setup';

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

/** Uploads an invented file, maps it as given (AI off) and runs the dry run. */
async function dryRun(r: Restaurant, file: string, mappings: [string, string][] | null, body: object = {}) {
  const analysed = await requestAnalysis(r, await uploaded(r, 'file.csv', Buffer.from(file, 'utf8')));
  await runAnalysis({ ...deps(), ai: null }, r, analysed.id);
  const proposed = await getJob(r, analysed.id);
  const mapped = await saveMapping(r, proposed, {
    mappings: mappings
      ? mappings.map(([sourceColumn, targetField]) => ({ sourceColumn, targetField }))
      : (proposed.mapping?.entries ?? []).map((e) => ({ sourceColumn: e.sourceColumn, targetField: e.targetField })),
    valueMappings: mappings ? [] : (proposed.mapping?.valueMappings ?? []),
  });
  const requested = await requestDryRun(r, mapped, body);
  expect(await runDryRun(deps(), r, requested.id)).toBe('validated');
  return { proposed, job: await getJob(r, requested.id) };
}

// Codex review of e960dd01, point 1 (DR-194): an imported yes, dated or not,
// never overrides an opt-out of the same email or number on another profile
// of the organisation (archived or merged too), unless the yes is dated after
// that no. Invented data; the phone is a fixture number of the repository.
describe('a dated import yes against an opt-out on another profile', () => {
  it('an earlier dated yes is not recorded (consent_opted_out); a yes dated after the no is', async () => {
    const r = await restaurant(app, 'codex-1-optout');
    const seed = async (
      name: string,
      email: string | null,
      phone: string | null,
      kind: string,
      archived: boolean,
      merged = false,
    ) => {
      const target = merged
        ? (
            await owner.query<{ id: string }>(
              `INSERT INTO guest (organisation_id, name) VALUES ($1, 'Doel') RETURNING id`,
              [r.scope.organisationId],
            )
          ).rows[0]!.id
        : null;
      const { rows } = await owner.query<{ id: string }>(
        `INSERT INTO guest (organisation_id, name, email, phone, archived_at, merged_into_id)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [r.scope.organisationId, name, email, phone, archived ? '2026-07-01T10:00:00Z' : null, target],
      );
      await owner.query(
        `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at, email_key, phone_key)
         VALUES ($1, $2, $3, false, 'unsubscribe', '2026-06-01T10:00:00Z', (SELECT consent_email_key(email_key) FROM guest WHERE id = $2), (SELECT consent_phone_key(phone) FROM guest WHERE id = $2))`,
        [r.scope.organisationId, rows[0]!.id, kind],
      );
    };
    await seed('Piet Oud', 'piet@example.test', null, 'marketing', true);
    await seed('Rita Oud', 'rita@example.test', null, 'marketing', true);
    await seed('Mia Oud', 'mia@example.test', null, 'marketing', false, true);
    await seed('Lies Oud', null, '+31612345001', 'marketing_sms', true);
    const file = [
      'Naam;E-mail;Telefoon;Nieuwsbrief;Datum nieuwsbrief;SMS;Datum SMS',
      // A yes dated before the June no: not recorded.
      'Piet Nieuw;piet@example.test;;ja;2026-01-15 10:00;;',
      // A yes dated after the June no: recorded.
      'Rita Nieuw;rita@example.test;;ja;2026-08-01 10:00;;',
      // The no is on a profile merged into another one: it binds the address too.
      'Mia Nieuw;mia@example.test;;ja;2026-01-15 10:00;;',
      // Marketing SMS: a yes dated before the no of the number: not recorded.
      'Lies Nieuw;lies@example.test;+31612345001;;;ja;2026-01-15 10:00',
    ].join('\n');
    const { job } = await dryRun(r, file, [
      ['Naam', 'guest.name'],
      ['E-mail', 'guest.email'],
      ['Telefoon', 'guest.phone'],
      ['Nieuwsbrief', 'guest.marketingConsent'],
      ['Datum nieuwsbrief', 'guest.marketingConsentAt'],
      ['SMS', 'guest.smsConsent'],
      ['Datum SMS', 'guest.smsConsentAt'],
    ]);
    const causes = await owner.query<{ row_number: number; causes: string[] }>(
      'SELECT row_number, causes FROM import_record WHERE import_job_id = $1 ORDER BY row_number',
      [job.id],
    );
    expect(causes.rows.map((row) => row.causes.includes('consent_opted_out'))).toEqual([true, false, true, true]);
    await requestCommit(r, job);
    expect(await commits.runCommit(r.scope, job.id)).toBe('committed');
    const recorded = await owner.query<{ name: string; kind: string }>(
      `SELECT g.name, c.kind FROM consent_event c JOIN guest g ON g.id = c.guest_id
        WHERE c.organisation_id = $1 AND c.granted AND c.import_job_id = $2 ORDER BY g.name`,
      [r.scope.organisationId, job.id],
    );
    expect(recorded.rows).toEqual([{ name: 'Rita Nieuw', kind: 'marketing' }]);
  });

  // The lead, 2026-12-20 (DR-194 (h)): review consent gets the same check. Invented data.
  it('a review yes (email or SMS) not dated after an opt-out of its contact is not recorded either', async () => {
    const r = await restaurant(app, 'codex-1-review');
    const seed = async (name: string, email: string | null, phone: string | null, kind: string, merged = false) => {
      const target = merged
        ? (
            await owner.query<{ id: string }>(
              `INSERT INTO guest (organisation_id, name) VALUES ($1, 'Doel') RETURNING id`,
              [r.scope.organisationId],
            )
          ).rows[0]!.id
        : null;
      const { rows } = await owner.query<{ id: string }>(
        `INSERT INTO guest (organisation_id, name, email, phone, archived_at, merged_into_id)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [r.scope.organisationId, name, email, phone, merged ? null : '2026-07-01T10:00:00Z', target],
      );
      await owner.query(
        `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at, email_key, phone_key)
         VALUES ($1, $2, $3, false, 'guest', '2026-06-01T10:00:00Z', (SELECT consent_email_key(email_key) FROM guest WHERE id = $2), (SELECT consent_phone_key(phone) FROM guest WHERE id = $2))`,
        [r.scope.organisationId, rows[0]!.id, kind],
      );
    };
    await seed('Piet Oud', 'piet@example.test', null, 'review_email');
    await seed('Rita Oud', 'rita@example.test', null, 'review_email');
    await seed('Mia Oud', 'mia@example.test', null, 'review_email', true);
    await seed('Lies Oud', null, '+31612345001', 'review_sms');
    await seed('Kees Oud', 'kees@example.test', null, 'review_email');
    const file = [
      'Naam;E-mail;Telefoon;Review mail;Datum review mail;Review sms;Datum review sms',
      // Dated before the June no of the address (archived profile): not recorded.
      'Piet Nieuw;piet@example.test;;ja;2026-01-15 10:00;;',
      // Dated after the no: recorded.
      'Rita Nieuw;rita@example.test;;ja;2026-08-01 10:00;;',
      // The no is on a merged profile: it binds the address too.
      'Mia Nieuw;mia@example.test;;ja;2026-01-15 10:00;;',
      // Review SMS: dated before the no of the number.
      'Lies Nieuw;lies@example.test;+31612345001;;;ja;2026-01-15 10:00',
      // Undated (dated by the import): never over an opt-out.
      'Kees Nieuw;kees@example.test;;ja;;;',
    ].join('\n');
    const { job } = await dryRun(r, file, [
      ['Naam', 'guest.name'],
      ['E-mail', 'guest.email'],
      ['Telefoon', 'guest.phone'],
      ['Review mail', 'guest.reviewEmailConsent'],
      ['Datum review mail', 'guest.reviewEmailConsentAt'],
      ['Review sms', 'guest.reviewSmsConsent'],
      ['Datum review sms', 'guest.reviewSmsConsentAt'],
    ]);
    const causes = await owner.query<{ causes: string[] }>(
      'SELECT causes FROM import_record WHERE import_job_id = $1 ORDER BY row_number',
      [job.id],
    );
    expect(causes.rows.map((row) => row.causes.includes('consent_opted_out'))).toEqual([true, false, true, true, true]);
    await requestCommit(r, job);
    expect(await commits.runCommit(r.scope, job.id)).toBe('committed');
    const recorded = await owner.query<{ name: string; kind: string }>(
      `SELECT g.name, c.kind FROM consent_event c JOIN guest g ON g.id = c.guest_id
        WHERE c.organisation_id = $1 AND c.granted AND c.import_job_id = $2 ORDER BY g.name`,
      [r.scope.organisationId, job.id],
    );
    expect(recorded.rows).toEqual([{ name: 'Rita Nieuw', kind: 'review_email' }]);
  });

  it('seconds count: a yes 30 seconds after the no is recorded, one 10 seconds before it is not (Codex delta, point 3)', async () => {
    const r = await restaurant(app, 'codex-d3-seconds');
    for (const email of ['sem@example.test', 'tes@example.test']) {
      const { rows } = await owner.query<{ id: string }>(
        `INSERT INTO guest (organisation_id, name, email, archived_at) VALUES ($1, 'Oud', $2, now()) RETURNING id`,
        [r.scope.organisationId, email],
      );
      // 10:00:20 in Amsterdam (summer time, UTC+2).
      await owner.query(
        `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at, email_key, phone_key)
         VALUES ($1, $2, 'marketing', false, 'guest', '2026-06-01T08:00:20Z', (SELECT consent_email_key(email_key) FROM guest WHERE id = $2), (SELECT consent_phone_key(phone) FROM guest WHERE id = $2))`,
        [r.scope.organisationId, rows[0]!.id],
      );
    }
    const file = [
      'Naam;E-mail;Nieuwsbrief;Datum nieuwsbrief',
      'Sem Nieuw;sem@example.test;ja;2026-06-01 10:00:50',
      'Tes Nieuw;tes@example.test;ja;2026-06-01 10:00:10',
    ].join('\n');
    const { job } = await dryRun(r, file, [
      ['Naam', 'guest.name'],
      ['E-mail', 'guest.email'],
      ['Nieuwsbrief', 'guest.marketingConsent'],
      ['Datum nieuwsbrief', 'guest.marketingConsentAt'],
    ]);
    const causes = await owner.query<{ causes: string[] }>(
      'SELECT causes FROM import_record WHERE import_job_id = $1 ORDER BY row_number',
      [job.id],
    );
    expect(causes.rows.map((row) => row.causes.includes('consent_opted_out'))).toEqual([false, true]);
    await requestCommit(r, job);
    expect(await commits.runCommit(r.scope, job.id)).toBe('committed');
    const recorded = await owner.query<{ name: string; occurred_at: Date }>(
      `SELECT g.name, c.occurred_at FROM consent_event c JOIN guest g ON g.id = c.guest_id
        WHERE c.organisation_id = $1 AND c.granted AND c.import_job_id = $2`,
      [r.scope.organisationId, job.id],
    );
    expect(recorded.rows.map((row) => [row.name, row.occurred_at.toISOString()])).toEqual([
      ['Sem Nieuw', '2026-06-01T08:00:50.000Z'],
    ]);
  });

  // Codex review of 1612437b: every review yes is in the preview's causes, and the commit checks again.
  describe('review consent in the preview and at the commit (Codex review of 1612437b)', () => {
    const REVIEW_MAPPINGS: [string, string][] = [
      ['Naam', 'guest.name'],
      ['E-mail', 'guest.email'],
      ['Review mail', 'guest.reviewEmailConsent'],
      ['Datum review mail', 'guest.reviewEmailConsentAt'],
      ['Nieuwsbrief', 'guest.marketingConsent'],
      ['Datum nieuwsbrief', 'guest.marketingConsentAt'],
    ];
    const HEAD = 'Naam;E-mail;Review mail;Datum review mail;Nieuwsbrief;Datum nieuwsbrief';
    const causesOf = async (jobId: string) =>
      (
        await owner.query<{ causes: string[] }>(
          'SELECT causes FROM import_record WHERE import_job_id = $1 ORDER BY row_number',
          [jobId],
        )
      ).rows.map((row) => row.causes);
    const recordedOf = async (r: Restaurant, jobId: string) =>
      (
        await owner.query<{ name: string; kind: string }>(
          `SELECT g.name, c.kind FROM consent_event c JOIN guest g ON g.id = c.guest_id
            WHERE c.organisation_id = $1 AND c.granted AND c.import_job_id = $2 ORDER BY g.name, c.kind`,
          [r.scope.organisationId, jobId],
        )
      ).rows;
    const optOut = async (organisationId: string, email: string, kind: string, at: string) => {
      const { rows } = await owner.query<{ id: string }>(
        `INSERT INTO guest (organisation_id, name, email, archived_at) VALUES ($1, 'Oud', $2, now()) RETURNING id`,
        [organisationId, email],
      );
      // DR-194 (j) items 14 and 17: every writer records the contact it acted on; a no without a key binds only
      // its own profile (here an archived one), never the address on another profile. So the opt-out of the
      // address carries its key, as an unsubscribe or staff no records it (e2cd61a8 keyed the other fixtures).
      await owner.query(
        `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at, email_key)
         VALUES ($1, $2, $3, false, 'guest', $4, (SELECT consent_email_key(email_key) FROM guest WHERE id = $2))`,
        [organisationId, rows[0]!.id, kind, at],
      );
    };

    it('a review yes for a guest that existed is in the preview (consent_not_recorded), without any opt-out', async () => {
      const r = await restaurant(app, 'codex-r-existing');
      await owner.query(`INSERT INTO guest (organisation_id, name, email) VALUES ($1, 'Eva Er', 'eva@example.test')`, [
        r.scope.organisationId,
      ]);
      const { job } = await dryRun(
        r,
        [HEAD, 'Eva Er;eva@example.test;ja;2026-01-15 10:00;;'].join('\n'),
        REVIEW_MAPPINGS,
      );
      expect((await causesOf(job.id))[0]).toContain('consent_not_recorded');
    });

    it('a review yes at the very second of the no is refused; the same address in another organisation does not count', async () => {
      const r = await restaurant(app, 'codex-r-tie');
      const other = await restaurant(app, 'codex-r-tie-other');
      // 10:00:20 in Amsterdam (summer time, UTC+2).
      await optOut(r.scope.organisationId, 'gelijk@example.test', 'review_email', '2026-06-01T08:00:20Z');
      await optOut(other.scope.organisationId, 'elders@example.test', 'review_email', '2026-06-01T08:00:20Z');
      const file = [
        HEAD,
        'Gijs Gelijk;gelijk@example.test;ja;2026-06-01 10:00:20;;',
        'Elke Elders;elders@example.test;ja;2026-01-15 10:00;;',
      ].join('\n');
      const { job } = await dryRun(r, file, REVIEW_MAPPINGS);
      expect((await causesOf(job.id)).map((causes) => causes.includes('consent_opted_out'))).toEqual([true, false]);
      await requestCommit(r, job);
      expect(await commits.runCommit(r.scope, job.id)).toBe('committed');
      expect(await recordedOf(r, job.id)).toEqual([{ name: 'Elke Elders', kind: 'review_email' }]);
    });

    // DR-194 (j) item 17, the safety net (the lead, 2026-12-21): a no written without a key (a direct insert, as
    // a writer that forgets the key would) gets the key of its profile's current contact from the trigger, so it
    // binds that address too; it can block too much, never too little.
    it("a no written without a key binds its profile's address: the same-second yes and an earlier one are refused", async () => {
      const r = await restaurant(app, 'codex-r-keyless');
      const keyless = async (email: string, kind: string, at: string) => {
        const { rows } = await owner.query<{ id: string }>(
          `INSERT INTO guest (organisation_id, name, email, archived_at) VALUES ($1, 'Oud', $2, now()) RETURNING id`,
          [r.scope.organisationId, email],
        );
        await owner.query(
          `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at)
           VALUES ($1, $2, $3, false, 'guest', $4)`,
          [r.scope.organisationId, rows[0]!.id, kind, at],
        );
      };
      await keyless('zonder@example.test', 'review_email', '2026-06-01T08:00:20Z');
      await keyless('zonder@example.test', 'marketing', '2026-06-01T08:00:20Z');
      await keyless('vroeg@example.test', 'review_email', '2026-06-01T08:00:20Z');
      const file = [
        HEAD,
        // 10:00:20 in Amsterdam: the very second of the no.
        'Zoe Zonder;zonder@example.test;ja;2026-06-01 10:00:20;ja;2026-06-01 10:00:20',
        'Vera Vroeg;vroeg@example.test;ja;2026-01-15 10:00;;',
        'Nina Nieuw;nieuw@example.test;ja;2026-01-15 10:00;;',
      ].join('\n');
      const { job } = await dryRun(r, file, REVIEW_MAPPINGS);
      expect((await causesOf(job.id)).map((causes) => causes.includes('consent_opted_out'))).toEqual([
        true,
        true,
        false,
      ]);
      await requestCommit(r, job);
      expect(await commits.runCommit(r.scope, job.id)).toBe('committed');
      expect(await recordedOf(r, job.id)).toEqual([{ name: 'Nina Nieuw', kind: 'review_email' }]);
      // DB-heavy integration test; under CI load up to ~16 s
    }, 30_000);

    it('an opt-out recorded between the dry run and the commit: the commit checks again and records nothing', async () => {
      const r = await restaurant(app, 'codex-r-between');
      const { job } = await dryRun(
        r,
        [HEAD, 'Tom Tussen;tussen@example.test;ja;2026-01-15 10:00;ja;2026-01-15 10:00'].join('\n'),
        REVIEW_MAPPINGS,
      );
      expect((await causesOf(job.id))[0]).not.toContain('consent_opted_out');
      await optOut(r.scope.organisationId, 'tussen@example.test', 'review_email', '2026-12-19T10:00:00Z');
      await optOut(r.scope.organisationId, 'tussen@example.test', 'marketing', '2026-12-19T10:00:00Z');
      await requestCommit(r, job);
      expect(await commits.runCommit(r.scope, job.id)).toBe('committed');
      expect(await recordedOf(r, job.id)).toEqual([]);
    });
  });
});
