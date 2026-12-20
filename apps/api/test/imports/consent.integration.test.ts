import type { INestApplication } from '@nestjs/common';
import { GuestExport, ImportJob } from '@guestit/contracts';
import {
  createDatabase,
  type Database,
  DEFAULT_SMS_PRICE_MILLIS,
  type JobQueue,
  locationGuests,
  memoryObjectStore,
  NotificationPlanner,
  NotificationSender,
  sendCampaignBatch,
  smsOptedOut,
  withTenantContext,
} from '@guestit/backend';
import type { Logger } from '@guestit/observability/node';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SYSTEM_ACTOR } from '../../src/modules/audit/audit-writer';
import { GuestService } from '../../src/modules/guests/guest.service';
import { ImportCommitService } from '../../src/modules/import/import-commit.service';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
import { content } from '../marketing/marketing-setup';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { TEST_ENCRYPTION_KEY } from '../support/test-keys';
import { FakeMailTransport, PUBLIC_BASE_URL } from '../support/test-worker';
import {
  getJob,
  requestAnalysis,
  requestCommit,
  requestDryRun,
  runAnalysis,
  runDryRun,
  saveMapping,
  sendResume,
  sendRollback,
  uploaded,
} from './imports-setup';

// DR-187 — the import records marketing consent. A guest export (no
// reservations) with a consent column and its date, against a real database:
//   - a mapped yes of a profile the import created is one consent event,
//     source `import`, dated by the file (past only; otherwise the import
//     moment), the job id in its audit record;
//   - no, empty, an unmapped column, or a profile that existed before: none;
//     an earlier opt-out is never overridden;
//   - a guest in several rows gets at most one event; a resumed commit none twice;
//     an earlier event of another kind does not count;
//   - DR-189: the SMS opt-in is a marketing_sms event under the same rules, from
//     a row that gives the profile its own phone; a rollback withdraws it too;
//   - the rollback leaves the events and archives the profiles, so no
//     campaign reaches them (the audience reads live profiles only);
//   - a profile the rollback cannot archive gets the import's yes withdrawn
//     (source `import_rollback`), unless a later own choice is the latest;
//   - review 2026-12-19: the sending batch counts an imported newsletter yes
//     for e-mail only, never for an SMS campaign; a campaign under way when
//     an import is rolled back reaches no archived profile (batch and send);
//     an undated yes is never recorded for an email or number that opted out
//     on another profile (a shared number), with the cause consent_opted_out;
//     the data export names an opt-out through a campaign link (`unsubscribe`);
//     the rollback withdraws only the consent event of its own job (import_job_id).

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
let commits: ImportCommitService;
let guests: GuestService;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const store = memoryObjectStore();
const deps = () => ({ db: worker, store, now: () => clock.now() });

// Amsterdam is UTC+1 in winter, UTC+2 in summer.
const FILE = [
  'Naam;E-mail;Nieuwsbrief;Opt-in datum',
  'Bram Bakker;bram@example.test;ja;2026-01-24 08:06',
  'Carla Claes;carla@example.test;nee;2026-02-01 10:00',
  'Daan Dekker;daan@example.test;;',
  'Fenna Fokker;fenna@example.test;nee;',
  'Fenna Fokker;fenna@example.test;ja;2025-06-30',
  'Anna de Vries;anna@example.test;ja;2026-03-01 09:00',
  'Gijs Groen;gijs@example.test;ja;2031-01-01 12:00',
  'Hanna Hof;hanna@example.test;ja;',
].join('\n');

const WITH_CONSENT = [
  { sourceColumn: 'Naam', targetField: 'guest.name' },
  { sourceColumn: 'E-mail', targetField: 'guest.email' },
  { sourceColumn: 'Nieuwsbrief', targetField: 'guest.marketingConsent' },
  { sourceColumn: 'Opt-in datum', targetField: 'guest.marketingConsentAt' },
];
const WITHOUT_CONSENT = [
  { sourceColumn: 'Naam', targetField: 'guest.name' },
  { sourceColumn: 'E-mail', targetField: 'guest.email' },
  { sourceColumn: 'Nieuwsbrief', targetField: null },
  { sourceColumn: 'Opt-in datum', targetField: null },
];

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, imports: { store } });
  commits = app.get(ImportCommitService);
  guests = app.get(GuestService);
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

/** A restaurant whose guest Anna opted out of marketing before the import. */
async function withAnna(): Promise<{ r: Restaurant; anna: string }> {
  counter += 1;
  const r = await restaurant(app, `consent-${counter}`);
  const { rows } = await owner.query<{ id: string }>(
    `INSERT INTO guest (organisation_id, name, email) VALUES ($1, 'Anna de Vries', 'anna@example.test') RETURNING id`,
    [r.scope.organisationId],
  );
  const anna = rows[0]!.id;
  await owner.query(
    `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at, email_key, phone_key)
     VALUES ($1, $2, 'marketing', true, 'staff', '2025-01-01T10:00:00Z', (SELECT consent_email_key(email_key) FROM guest WHERE id = $2), (SELECT consent_phone_key(phone) FROM guest WHERE id = $2)),
            ($1, $2, 'marketing', false, 'guest', '2025-05-01T10:00:00Z', (SELECT consent_email_key(email_key) FROM guest WHERE id = $2), (SELECT consent_phone_key(phone) FROM guest WHERE id = $2))`,
    [r.scope.organisationId, anna],
  );
  return { r, anna };
}

async function ready(r: Restaurant, mappings: object[], file = FILE): Promise<ImportJob> {
  const job = await requestAnalysis(r, await uploaded(r, 'consent.csv', Buffer.from(file, 'utf8')));
  await runAnalysis({ ...deps(), ai: null }, r, job.id);
  const mapped = await saveMapping(r, await getJob(r, job.id), { mappings } as never);
  const requested = await requestDryRun(r, mapped);
  expect(await runDryRun(deps(), r, requested.id)).toBe('validated');
  return getJob(r, requested.id);
}

async function events(r: Restaurant) {
  const { rows } = await owner.query<{ email: string; granted: boolean; source: string; occurred_at: Date }>(
    `SELECT g.email, c.granted, c.source, c.occurred_at FROM consent_event c JOIN guest g ON g.id = c.guest_id
     WHERE c.organisation_id = $1 AND c.kind = 'marketing' ORDER BY g.email, c.occurred_at`,
    [r.scope.organisationId],
  );
  return rows.map((row) => ({ ...row, occurred_at: row.occurred_at.toISOString() }));
}

// Campaign batches as the worker runs them (sendCampaignBatch), on a campaign that is already sending: the snapshot is
// taken, so the batch's own consent check decides. The planner writes the notification row; its job is not queued.
const QUIET = { info: () => undefined, warn: () => undefined, error: () => undefined } as unknown as Logger;
const planner = new NotificationPlanner({ enqueue: () => Promise.resolve() } as unknown as JobQueue, { sms: true });

async function sendingCampaign(r: Restaurant, channel: 'email' | 'sms'): Promise<string> {
  const { organisationId, locationId } = r.scope;
  await owner.query(
    `INSERT INTO marketing_location_settings (location_id, organisation_id, sms_budget_cents) VALUES ($1, $2, 100000)
     ON CONFLICT (location_id) DO NOTHING`,
    [locationId, organisationId],
  );
  const { rows } = await owner.query<{ id: string }>(
    `INSERT INTO marketing_campaign (organisation_id, location_id, name, status, channel, default_language, content,
       sms_content, scheduled_at, next_batch_at, started_at)
     VALUES ($1, $2, 'After the import', 'sending', $3, 'nl', $4, $5, $6, $6, $6) RETURNING id`,
    [
      organisationId,
      locationId,
      channel,
      JSON.stringify(channel === 'email' ? content : {}),
      channel === 'sms' ? JSON.stringify({ nl: { text: 'Hoi {firstname}, vrijdag oesteravond!' } }) : null,
      clock.now(),
    ],
  );
  return rows[0]!.id;
}

/** A recipient of the snapshot, still pending, sent on the consent event `consentEventId`. */
async function pendingRecipient(r: Restaurant, campaignId: string, guestId: string, consentEventId: string) {
  await owner.query(
    `INSERT INTO marketing_recipient (organisation_id, location_id, campaign_id, guest_id, language, basis,
       consent_event_id)
     VALUES ($1, $2, $3, $4, 'nl', 'consent', $5)`,
    [r.scope.organisationId, r.scope.locationId, campaignId, guestId, consentEventId],
  );
}

const runBatch = (r: Restaurant, campaignId: string) =>
  sendCampaignBatch(worker, planner, r.scope, campaignId, clock.now(), QUIET, {
    publicBaseUrl: PUBLIC_BASE_URL,
    replyCapable: true,
    priceMillis: DEFAULT_SMS_PRICE_MILLIS,
  });

async function recipients(campaignId: string) {
  const { rows } = await owner.query<{ guest_id: string; status: string; skip_reason: string | null }>(
    `SELECT guest_id, status, skip_reason FROM marketing_recipient WHERE campaign_id = $1`,
    [campaignId],
  );
  return Object.fromEntries(rows.map((row) => [row.guest_id, { status: row.status, skipReason: row.skip_reason }]));
}

const IMPORTED = [
  { email: 'bram@example.test', granted: true, source: 'import', occurred_at: '2026-01-24T07:06:00.000Z' },
  { email: 'fenna@example.test', granted: true, source: 'import', occurred_at: '2025-06-29T22:00:00.000Z' },
  { email: 'gijs@example.test', granted: true, source: 'import', occurred_at: '2026-09-24T10:00:00.000Z' },
  { email: 'hanna@example.test', granted: true, source: 'import', occurred_at: '2026-09-24T10:00:00.000Z' },
];
const ANNA = [
  { email: 'anna@example.test', granted: true, source: 'staff', occurred_at: '2025-01-01T10:00:00.000Z' },
  { email: 'anna@example.test', granted: false, source: 'guest', occurred_at: '2025-05-01T10:00:00.000Z' },
];

describe('the import records marketing consent (DR-187)', () => {
  it('a mapped yes of a created profile is one event dated by the file; no, empty and an existing guest are not', async () => {
    const { r, anna } = await withAnna();
    const job = await ready(r, WITH_CONSENT);
    // Anna's yes is not recorded and the preview says so (consent_not_recorded).
    expect(job.preview?.causes).toEqual([{ cause: 'consent_not_recorded', count: 1 }]);
    await requestCommit(r, job);
    expect(await commits.runCommit(r.scope, job.id)).toBe('committed');

    // Bram: the file's date (Amsterdam, winter). Fenna: one event although two rows, the second's
    // date-only value at midnight (summer). Gijs: a date in the future becomes the import moment.
    // Hanna: no date, the import moment. Carla (no), Daan (empty): none.
    expect(await events(r)).toEqual([...ANNA, ...IMPORTED]);

    // Anna existed and had opted out: the import's yes does not override it.
    const { rows: latest } = await owner.query<{ granted: boolean }>(
      `SELECT granted FROM consent_event WHERE guest_id = $1 AND kind = 'marketing'
       ORDER BY occurred_at DESC, id DESC LIMIT 1`,
      [anna],
    );
    expect(latest[0]!.granted).toBe(false);

    // Each event's audit record names the job.
    const { rows: audits } = await owner.query<{ after: { source: string; importJobId: string } }>(
      `SELECT after_json AS after FROM audit_event WHERE organisation_id = $1 AND action = 'guest.consent_granted'`,
      [r.scope.organisationId],
    );
    expect(audits).toHaveLength(4);
    for (const audit of audits) expect(audit.after).toMatchObject({ source: 'import', importJobId: job.id });
  });

  it('an unmapped consent column records nothing', async () => {
    const { r } = await withAnna();
    const job = await ready(r, WITHOUT_CONSENT);
    await requestCommit(r, job);
    expect(await commits.runCommit(r.scope, job.id)).toBe('committed');
    expect(await events(r)).toEqual(ANNA);
  });

  it('an interrupted commit that resumes writes no event twice', async () => {
    const { r } = await withAnna();
    const job = await ready(r, WITH_CONSENT);
    await requestCommit(r, job);
    expect(await commits.runCommit(r.scope, job.id, { batchSize: 2, stopAfterBatches: 2 })).toBe('interrupted');
    const res = await sendResume(r, await getJob(r, job.id));
    expect(res.status, JSON.stringify(res.body)).toBe(202);
    expect(await commits.runCommit(r.scope, job.id, { batchSize: 2 })).toBe('committed');
    expect(await events(r)).toEqual([...ANNA, ...IMPORTED]);
  });

  it('the rollback leaves the events and archives the profiles, so no campaign reaches them', async () => {
    const { r } = await withAnna();
    const job = await ready(r, WITH_CONSENT);
    await requestCommit(r, job);
    expect(await commits.runCommit(r.scope, job.id)).toBe('committed');
    // The audience reads guests known at the location; the import gives none (see DR-187), so the test adds them.
    await owner.query(
      `INSERT INTO guest_location_data (organisation_id, location_id, guest_id)
       SELECT organisation_id, $2, id FROM guest WHERE organisation_id = $1`,
      [r.scope.organisationId, r.scope.locationId],
    );
    const audience = () =>
      withTenantContext(worker, r.scope, (trx) => locationGuests(trx, r.scope.organisationId, r.scope.locationId!));
    const before = await audience();
    expect(
      before
        .filter((g) => g.consent?.granted && g.consent.source === 'import')
        .map((g) => g.email)
        .sort(),
    ).toEqual(IMPORTED.map((e) => e.email));

    const done = await getJob(r, job.id);
    expect((await sendRollback(r, done, 'Wrong file')).status).toBe(202);
    expect(await commits.runRollback(r.scope, job.id)).toBe('rolled_back');

    // The events stay (they are never changed); each import yes is followed by the rollback's withdrawal, also on an
    // archived profile (DR-194 (j), Codex round 2, point 3); the profiles are archived.
    const kept = await events(r);
    expect(kept.filter((e) => e.source !== 'import_rollback')).toEqual([...ANNA, ...IMPORTED]);
    expect(kept.filter((e) => e.source === 'import_rollback').map((e) => [e.email, e.granted])).toEqual(
      IMPORTED.map((e) => [e.email, false]),
    );
    const { rows } = await owner.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM guest WHERE organisation_id = $1 AND archived_at IS NOT NULL`,
      [r.scope.organisationId],
    );
    expect(rows[0]!.n).toBe(6);
    // Only Anna is left for a campaign, with her opt-out.
    const after = await audience();
    expect(after.map((g) => ({ email: g.email, granted: g.consent?.granted }))).toEqual([
      { email: 'anna@example.test', granted: false },
    ]);
    // The rollback's counts are the profiles, not the consent events.
    expect((await getJob(r, job.id)).rollback).toMatchObject({ reverted: 6, skipped: 0, failed: 0 });
  });

  // Review 2026-12-19: a profile the rollback cannot archive must not keep the import's yes.
  it('a profile that stays live after the rollback gets the consent withdrawn; a later own choice stays', async () => {
    const { r } = await withAnna();
    const job = await ready(r, WITH_CONSENT);
    await requestCommit(r, job);
    expect(await commits.runCommit(r.scope, job.id)).toBe('committed');
    const idOf = async (email: string) =>
      (
        await owner.query<{ id: string }>(`SELECT id FROM guest WHERE organisation_id = $1 AND email = $2`, [
          r.scope.organisationId,
          email,
        ])
      ).rows[0]!.id;
    const bram = await idOf('bram@example.test');
    const hanna = await idOf('hanna@example.test');
    // Someone changed Bram and Hanna after the import, so the rollback cannot archive them (version check).
    await owner.query(`UPDATE guest SET version = version + 1 WHERE id = ANY ($1)`, [[bram, hanna]]);
    // Hanna then opted in herself, after the import.
    await owner.query(
      `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at, email_key, phone_key)
       VALUES ($1, $2, 'marketing', true, 'guest', '2026-09-24T10:30:00Z', (SELECT consent_email_key(email_key) FROM guest WHERE id = $2), (SELECT consent_phone_key(phone) FROM guest WHERE id = $2))`,
      [r.scope.organisationId, hanna],
    );

    clock.advance(3_600_000);
    try {
      const done = await getJob(r, job.id);
      expect((await sendRollback(r, done, 'Wrong file')).status).toBe(202);
      expect(await commits.runRollback(r.scope, job.id)).toBe('rolled_back');
    } finally {
      clock.advance(-3_600_000);
    }

    // Bram stays live; the import's yes is followed by a withdrawal of the rollback, so it is no longer in force.
    const history = async (guestId: string) =>
      (
        await owner.query<{ granted: boolean; source: string }>(
          `SELECT granted, source FROM consent_event WHERE guest_id = $1 AND kind = 'marketing'
           ORDER BY occurred_at, id`,
          [guestId],
        )
      ).rows;
    expect(await history(bram)).toEqual([
      { granted: true, source: 'import' },
      { granted: false, source: 'import_rollback' },
    ]);
    // Hanna's own later yes is the latest event: the rollback leaves it.
    expect(await history(hanna)).toEqual([
      { granted: true, source: 'import' },
      { granted: true, source: 'guest' },
    ]);
    // Archived profiles (Fenna, Gijs) get the withdrawal too (DR-194 (j), Codex round 2, point 3).
    expect((await events(r)).filter((e) => e.source === 'import_rollback').map((e) => e.email)).toEqual([
      'bram@example.test',
      'fenna@example.test',
      'gijs@example.test',
    ]);
    // Each withdrawal is audited with the job.
    const { rows: audits } = await owner.query<{ entity_id: string; after: object }>(
      `SELECT entity_id, after_json AS after FROM audit_event
       WHERE organisation_id = $1 AND action = 'guest.consent_withdrawn'`,
      [r.scope.organisationId],
    );
    expect(audits).toHaveLength(3);
    expect(audits).toContainEqual({
      entity_id: bram,
      after: { kind: 'marketing', granted: false, source: 'import_rollback', importJobId: job.id },
    });
    // The consent in force, as the guest profile shows it.
    const { rows: state } = await owner.query<{ id: string; granted: boolean }>(
      `SELECT DISTINCT ON (guest_id) guest_id AS id, granted FROM consent_event
       WHERE guest_id = ANY ($1) AND kind = 'marketing' ORDER BY guest_id, occurred_at DESC, id DESC`,
      [[bram, hanna]],
    );
    expect(Object.fromEntries(state.map((s) => [s.id, s.granted]))).toEqual({ [bram]: false, [hanna]: true });
    expect((await getJob(r, job.id)).rollback).toMatchObject({ reverted: 4, skipped: 2, failed: 0 });
  });

  // Review 2026-12-19: an unreadable date was a row error, so the documented fallback never ran.
  it('an unreadable consent date imports the row; the consent is dated by the import, with a notice', async () => {
    const { r } = await withAnna();
    const file = [
      'Naam;E-mail;Nieuwsbrief;Opt-in datum',
      'Ivo IJzer;ivo@example.test;ja;gisteren',
      'Jet Jansen;jet@example.test;nee;ooit',
    ].join('\n');
    const job = await ready(r, WITH_CONSENT, file);
    expect(job.preview).toMatchObject({ invalid: 0, guests: { new: 2 } });
    // Only Ivo's yes is dated by the import: Jet gives no consent, so her date does not matter.
    expect(job.preview?.causes).toEqual([{ cause: 'consent_date_unreadable', count: 1 }]);
    await requestCommit(r, job);
    expect(await commits.runCommit(r.scope, job.id)).toBe('committed');
    expect(await events(r)).toEqual([
      ...ANNA,
      { email: 'ivo@example.test', granted: true, source: 'import', occurred_at: '2026-09-24T10:00:00.000Z' },
    ]);
    const { rows } = await owner.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM guest WHERE organisation_id = $1 AND email IN ('ivo@example.test', 'jet@example.test')`,
      [r.scope.organisationId],
    );
    expect(rows[0]!.n).toBe(2);
  });

  // Review 2026-12-19: rows grouped by a shared phone gave one row's yes to the profile of another row's email.
  it('a yes counts only from a row that gives the profile its own email; other rows get a notice', async () => {
    const { r } = await withAnna();
    const file = [
      'Naam;E-mail;Telefoon;Nieuwsbrief;Opt-in datum',
      'Kees Kok;kees@example.test;+31612345001;nee;',
      'Lies Kok;;+31612345001;ja;2026-03-01 09:00',
      'Mies Mol;;+31612345002;ja;',
      'Olga Oost;;+31612345003;nee;',
      'Olga Oost;olga@example.test;+31612345003;ja;2026-04-01 09:00',
    ].join('\n');
    const mappings = [...WITH_CONSENT, { sourceColumn: 'Telefoon', targetField: 'guest.phone' }];
    const job = await ready(r, mappings, file);
    // Lies joins Kees by the phone; Mies has no email; Olga's own row with the email gives her yes.
    expect(job.preview).toMatchObject({ invalid: 0, guests: { new: 3 } });
    expect(job.preview?.causes).toEqual([{ cause: 'consent_other_contact', count: 2 }]);
    await requestCommit(r, job);
    expect(await commits.runCommit(r.scope, job.id)).toBe('committed');
    expect(await events(r)).toEqual([
      ...ANNA,
      { email: 'olga@example.test', granted: true, source: 'import', occurred_at: '2026-04-01T07:00:00.000Z' },
    ]);
    const { rows } = await owner.query<{ email: string | null; n: number }>(
      `SELECT g.email, count(c.id)::int AS n FROM guest g LEFT JOIN consent_event c ON c.guest_id = g.id
       WHERE g.organisation_id = $1 AND g.phone IS NOT NULL GROUP BY g.email ORDER BY g.email NULLS LAST`,
      [r.scope.organisationId],
    );
    expect(rows).toEqual([
      { email: 'kees@example.test', n: 0 },
      { email: 'olga@example.test', n: 1 },
      { email: null, n: 0 },
    ]);
  });

  it('the imported consent checks for an earlier event of its own kind only', async () => {
    const { r, anna } = await withAnna();
    // Kees has only a marketing-SMS opt-out (the SMS opt-out link): another kind.
    const { rows } = await owner.query<{ id: string }>(
      `INSERT INTO guest (organisation_id, name, email) VALUES ($1, 'Kees Klaas', 'kees@example.test') RETURNING id`,
      [r.scope.organisationId],
    );
    const kees = rows[0]!.id;
    await owner.query(
      `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at, email_key, phone_key)
       VALUES ($1, $2, 'marketing_sms', false, 'unsubscribe', '2025-06-01T10:00:00Z', (SELECT consent_email_key(email_key) FROM guest WHERE id = $2), (SELECT consent_phone_key(phone) FROM guest WHERE id = $2))`,
      [r.scope.organisationId, kees],
    );
    const record = (id: string) =>
      withTenantContext(worker, r.scope, (trx) =>
        guests.recordImportedConsent(
          trx,
          r.scope.organisationId,
          id,
          'marketing',
          clock.now(),
          SYSTEM_ACTOR,
          randomUUID(),
        ),
      );
    // Anna's own marketing events stop it; Kees's marketing-SMS event does not.
    expect(await record(anna)).toBe(false);
    expect(await record(kees)).toBe(true);
  });

  // DR-189: the SMS opt-in, under the same rules with the row's own phone (lead decision 2026-12-19).
  it('an SMS opt-in is a marketing_sms event from a row with the profile its own phone; a rollback withdraws it', async () => {
    const { r } = await withAnna();
    const file = [
      'Naam;E-mail;Telefoon;Nieuwsbrief;SMS optin market;Registration date optin SMS',
      'Pim Post;pim@example.test;+31612345101;nee;ja;2026-02-01 09:00',
      'Roos Rood;roos@example.test;06 12345102;ja;ja;',
      'Sem Smit;sem@example.test;;nee;ja;',
      'Sem Smit;sem@example.test;+31612345103;nee;nee;',
      'Anna de Vries;anna@example.test;+31612345104;nee;ja;',
      'Tom Tak;tom@example.test;+31612345105;nee;ja;ooit',
    ].join('\n');
    const mappings = [
      ...WITH_CONSENT.filter((m) => m.targetField !== 'guest.marketingConsentAt'),
      { sourceColumn: 'Telefoon', targetField: 'guest.phone' },
      { sourceColumn: 'SMS optin market', targetField: 'guest.smsConsent' },
      { sourceColumn: 'Registration date optin SMS', targetField: 'guest.smsConsentAt' },
    ];
    const job = await ready(r, mappings, file);
    // Sem's yes comes from his row without the phone; Anna existed; Tom's date cannot be read.
    expect(job.preview).toMatchObject({ invalid: 0, guests: { new: 4 } });
    expect([...(job.preview?.causes ?? [])].sort((a, b) => a.cause.localeCompare(b.cause))).toEqual([
      { cause: 'consent_date_unreadable', count: 1 },
      { cause: 'consent_not_recorded', count: 1 },
      { cause: 'consent_other_contact', count: 1 },
    ]);
    await requestCommit(r, job);
    expect(await commits.runCommit(r.scope, job.id)).toBe('committed');

    const smsEvents = async () => {
      const { rows } = await owner.query<{ email: string; granted: boolean; source: string; occurred_at: Date }>(
        `SELECT g.email, c.granted, c.source, c.occurred_at FROM consent_event c JOIN guest g ON g.id = c.guest_id
         WHERE c.organisation_id = $1 AND c.kind = 'marketing_sms' ORDER BY g.email, c.occurred_at, c.id`,
        [r.scope.organisationId],
      );
      return rows.map((row) => ({ ...row, occurred_at: row.occurred_at.toISOString() }));
    };
    // Pim: the file's date (Amsterdam, winter). Roos: her number as written in the country of the organisation is
    // the profile's. Tom: the import moment.
    const imported = [
      { email: 'pim@example.test', granted: true, source: 'import', occurred_at: '2026-02-01T08:00:00.000Z' },
      { email: 'roos@example.test', granted: true, source: 'import', occurred_at: '2026-09-24T10:00:00.000Z' },
      { email: 'tom@example.test', granted: true, source: 'import', occurred_at: '2026-09-24T10:00:00.000Z' },
    ];
    expect(await smsEvents()).toEqual(imported);
    // The SMS opt-in is no newsletter consent: only Roos's own newsletter yes is a marketing event.
    expect(await events(r)).toEqual([
      ...ANNA,
      { email: 'roos@example.test', granted: true, source: 'import', occurred_at: '2026-09-24T10:00:00.000Z' },
    ]);

    // A marketing-SMS yes is the consent of an SMS recipient (rules.ts); the audience carries it.
    await owner.query(
      `INSERT INTO guest_location_data (organisation_id, location_id, guest_id)
       SELECT organisation_id, $2, id FROM guest WHERE organisation_id = $1`,
      [r.scope.organisationId, r.scope.locationId],
    );
    const audience = await withTenantContext(worker, r.scope, (trx) =>
      locationGuests(trx, r.scope.organisationId, r.scope.locationId!),
    );
    expect(
      audience
        .filter((g) => g.smsMarketingConsent)
        .map((g) => g.email)
        .sort(),
    ).toEqual(imported.map((e) => e.email));

    // Pim's profile changes meanwhile, so the rollback cannot archive it: his imported SMS yes is withdrawn.
    const { rows } = await owner.query<{ id: string }>(
      `SELECT id FROM guest WHERE organisation_id = $1 AND email = 'pim@example.test'`,
      [r.scope.organisationId],
    );
    await owner.query(`UPDATE guest SET version = version + 1 WHERE id = $1`, [rows[0]!.id]);
    clock.advance(3_600_000);
    try {
      expect((await sendRollback(r, await getJob(r, job.id), 'Wrong file')).status).toBe(202);
      expect(await commits.runRollback(r.scope, job.id)).toBe('rolled_back');
    } finally {
      clock.advance(-3_600_000);
    }
    expect((await smsEvents()).filter((e) => e.email === 'pim@example.test')).toEqual([
      imported[0],
      { email: 'pim@example.test', granted: false, source: 'import_rollback', occurred_at: '2026-09-24T11:00:00.000Z' },
    ]);
  });

  it('the data export lists the withdrawal with its source', async () => {
    const { r } = await withAnna();
    const job = await ready(r, WITH_CONSENT);
    await requestCommit(r, job);
    expect(await commits.runCommit(r.scope, job.id)).toBe('committed');
    const { rows } = await owner.query<{ id: string }>(
      `SELECT id FROM guest WHERE organisation_id = $1 AND email = 'bram@example.test'`,
      [r.scope.organisationId],
    );
    const bram = rows[0]!.id;
    await owner.query(`UPDATE guest SET version = version + 1 WHERE id = $1`, [bram]);
    clock.advance(3_600_000);
    try {
      expect((await sendRollback(r, await getJob(r, job.id), 'Wrong file')).status).toBe(202);
      expect(await commits.runRollback(r.scope, job.id)).toBe('rolled_back');
    } finally {
      clock.advance(-3_600_000);
    }
    const res = await r.admin.send(
      'post',
      `/orgs/${r.scope.organisationId}/guests/${bram}/export`,
      { reason: 'Access request' },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.consentHistory.map((e: { granted: boolean; source: string }) => [e.granted, e.source])).toEqual([
      [true, 'import'],
      [false, 'import_rollback'],
    ]);
  });

  // Codex C4: the rollback knew its own event by the source `import` only, which staff can record as well.
  it('a rollback withdraws only its own job’s consent, never a later one staff recorded with the source import', async () => {
    const { r } = await withAnna();
    const org = r.scope.organisationId;
    const job = await ready(r, WITH_CONSENT);
    await requestCommit(r, job);
    expect(await commits.runCommit(r.scope, job.id)).toBe('committed');
    const { rows } = await owner.query<{ id: string }>(
      `SELECT id FROM guest WHERE organisation_id = $1 AND email = 'bram@example.test'`,
      [org],
    );
    const bram = rows[0]!.id;
    clock.advance(3_600_000);
    try {
      // An hour later staff record Bram's yes through the consent route, with the source `import`.
      const res = await r.admin.send(
        'post',
        `/orgs/${org}/guests/${bram}/consent-events`,
        { kind: 'marketing', granted: true, source: 'import' },
        { headers: idempotency() },
      );
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      // Bram's profile changed meanwhile, so the rollback cannot archive it and looks at his consent.
      await owner.query(`UPDATE guest SET version = version + 1 WHERE id = $1`, [bram]);
      clock.advance(3_600_000);
      expect((await sendRollback(r, await getJob(r, job.id), 'Wrong file')).status).toBe(202);
      expect(await commits.runRollback(r.scope, job.id)).toBe('rolled_back');
    } finally {
      clock.advance(-7_200_000);
    }
    const history = async () =>
      (
        await owner.query<{ granted: boolean; source: string; import_job_id: string | null }>(
          `SELECT granted, source, import_job_id FROM consent_event WHERE guest_id = $1 AND kind = 'marketing'
           ORDER BY occurred_at, id`,
          [bram],
        )
      ).rows;
    // Staff's later yes is the latest event and stays in force: no withdrawal.
    expect((await history()).map((e) => [e.granted, e.source])).toEqual([
      [true, 'import'],
      [true, 'import'],
    ]);
    // Only the import's own event names the job.
    expect((await history()).map((e) => e.import_job_id)).toEqual([job.id, null]);
  });

  // Codex C5: ConsentHistorySource lacked `unsubscribe`, which the database accepts (the opt-out link).
  it('the data export lists an opt-out through a campaign link with its source, within the contract', async () => {
    const { r } = await withAnna();
    const org = r.scope.organisationId;
    const { rows } = await owner.query<{ id: string }>(
      `INSERT INTO guest (organisation_id, name, email, phone)
       VALUES ($1, 'Ugo Uit', 'ugo@example.test', '+31612345401') RETURNING id`,
      [org],
    );
    const ugo = rows[0]!.id;
    await owner.query(
      `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at, email_key, phone_key)
       VALUES ($1, $2, 'marketing', true, 'staff', '2026-03-01T10:00:00Z', (SELECT consent_email_key(email_key) FROM guest WHERE id = $2), (SELECT consent_phone_key(phone) FROM guest WHERE id = $2)),
              ($1, $2, 'marketing', false, 'unsubscribe', '2026-04-01T10:00:00Z', (SELECT consent_email_key(email_key) FROM guest WHERE id = $2), (SELECT consent_phone_key(phone) FROM guest WHERE id = $2)),
              ($1, $2, 'marketing_sms', false, 'unsubscribe', '2026-05-01T10:00:00Z', (SELECT consent_email_key(email_key) FROM guest WHERE id = $2), (SELECT consent_phone_key(phone) FROM guest WHERE id = $2))`,
      [org, ugo],
    );
    const res = await r.admin.send(
      'post',
      `/orgs/${org}/guests/${ugo}/export`,
      { reason: 'Access request' },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const exported = GuestExport.parse(res.body);
    expect(exported.consentHistory.map((e) => [e.kind, e.granted, e.source])).toEqual([
      ['marketing', true, 'staff'],
      ['marketing', false, 'unsubscribe'],
      ['marketing_sms', false, 'unsubscribe'],
    ]);
  });

  // Codex C3: phone numbers are not unique, and an undated grant got the import moment, so a new profile on the
  // number of a guest who had opted out became the latest event of that number (the sender reads it so).
  it('an undated yes never overrides an opt-out of its number or address on another profile', async () => {
    const { r } = await withAnna();
    const org = r.scope.organisationId;
    const SHARED = '+31612345301';
    // Four live profiles share the number, more than the threshold (3, DR-26), so it matches none of them.
    // Xavier opted out of marketing SMS through the link.
    const shared: string[] = [];
    for (const name of ['Xavier Xu', 'Xenia Xu', 'Xander Xu', 'Xara Xu']) {
      const { rows } = await owner.query<{ id: string }>(
        `INSERT INTO guest (organisation_id, name, phone) VALUES ($1, $2, $3) RETURNING id`,
        [org, name, SHARED],
      );
      shared.push(rows[0]!.id);
    }
    await owner.query(
      `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at, email_key, phone_key)
       VALUES ($1, $2, 'marketing_sms', false, 'unsubscribe', '2026-06-01T10:00:00Z', (SELECT consent_email_key(email_key) FROM guest WHERE id = $2), (SELECT consent_phone_key(phone) FROM guest WHERE id = $2))`,
      [org, shared[0]],
    );
    // Wout's profile came from an earlier import that was rolled back (archived); he had unsubscribed first.
    const { rows: wout } = await owner.query<{ id: string }>(
      `INSERT INTO guest (organisation_id, name, email, archived_at)
       VALUES ($1, 'Wout Wit', 'wout@example.test', '2026-07-01T10:00:00Z') RETURNING id`,
      [org],
    );
    await owner.query(
      `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at, email_key, phone_key)
       VALUES ($1, $2, 'marketing', false, 'unsubscribe', '2026-06-15T10:00:00Z', (SELECT consent_email_key(email_key) FROM guest WHERE id = $2), (SELECT consent_phone_key(phone) FROM guest WHERE id = $2))`,
      [org, wout[0]!.id],
    );
    const file = [
      'Naam;E-mail;Telefoon;Nieuwsbrief;SMS optin market;Registration date optin SMS',
      'Yara Yilmaz;yara@example.test;06 12345301;nee;ja;',
      'Wout Wit;wout@example.test;;ja;nee;',
      'Zeno Zwart;zeno@example.test;+31612345302;ja;ja;',
    ].join('\n');
    const mappings = [
      { sourceColumn: 'Naam', targetField: 'guest.name' },
      { sourceColumn: 'E-mail', targetField: 'guest.email' },
      { sourceColumn: 'Telefoon', targetField: 'guest.phone' },
      { sourceColumn: 'Nieuwsbrief', targetField: 'guest.marketingConsent' },
      { sourceColumn: 'SMS optin market', targetField: 'guest.smsConsent' },
      { sourceColumn: 'Registration date optin SMS', targetField: 'guest.smsConsentAt' },
    ];
    const job = await ready(r, mappings, file);
    // All three are new profiles; Yara's and Wout's undated yes meet an opt-out, Zeno's does not.
    expect(job.preview).toMatchObject({ invalid: 0, guests: { new: 3 } });
    expect(job.preview?.causes).toEqual([{ cause: 'consent_opted_out', count: 2 }]);
    await requestCommit(r, job);
    expect(await commits.runCommit(r.scope, job.id)).toBe('committed');

    const { rows: recorded } = await owner.query<{ email: string; kind: string; source: string }>(
      `SELECT g.email, c.kind, c.source FROM consent_event c JOIN guest g ON g.id = c.guest_id
       WHERE c.organisation_id = $1 AND g.email IN ('yara@example.test', 'wout@example.test', 'zeno@example.test')
         AND g.archived_at IS NULL
       ORDER BY g.email, c.kind`,
      [org],
    );
    expect(recorded).toEqual([
      { email: 'zeno@example.test', kind: 'marketing', source: 'import' },
      { email: 'zeno@example.test', kind: 'marketing_sms', source: 'import' },
    ]);
    // The number stays opted out of marketing SMS, as the sender reads it across its profiles.
    const optedOut = await withTenantContext(worker, r.scope, (trx) =>
      smsOptedOut(trx, org, SHARED, null, 'marketing_sms'),
    );
    expect(optedOut).toBe(true);
  });
});

describe('campaigns after an import (review 2026-12-19)', () => {
  /** The latest consent event of each kind per guest, by email. */
  async function consentIds(r: Restaurant) {
    const { rows } = await owner.query<{ email: string; id: string; guest_id: string; kind: string }>(
      `SELECT DISTINCT ON (c.guest_id, c.kind) g.email, c.id, c.guest_id, c.kind FROM consent_event c
       JOIN guest g ON g.id = c.guest_id WHERE c.organisation_id = $1 AND c.granted
       ORDER BY c.guest_id, c.kind, c.occurred_at DESC, c.id DESC`,
      [r.scope.organisationId],
    );
    return (email: string, kind: string) => rows.find((row) => row.email === email && row.kind === kind)!;
  }

  // Codex C1: an imported newsletter yes without an SMS yes made the guest an SMS recipient.
  it('an SMS batch skips a guest whose only yes is the imported newsletter consent', async () => {
    const { r } = await withAnna();
    const file = [
      'Naam;E-mail;Telefoon;Nieuwsbrief;SMS optin market',
      'Uma Uil;uma@example.test;+31612345201;ja;nee',
      'Vera Vos;vera@example.test;+31612345202;nee;ja',
    ].join('\n');
    const mappings = [
      { sourceColumn: 'Naam', targetField: 'guest.name' },
      { sourceColumn: 'E-mail', targetField: 'guest.email' },
      { sourceColumn: 'Telefoon', targetField: 'guest.phone' },
      { sourceColumn: 'Nieuwsbrief', targetField: 'guest.marketingConsent' },
      { sourceColumn: 'SMS optin market', targetField: 'guest.smsConsent' },
    ];
    const job = await ready(r, mappings, file);
    await requestCommit(r, job);
    expect(await commits.runCommit(r.scope, job.id)).toBe('committed');
    // Wim gave his marketing yes at the restaurant (staff): for him DR-176 (a) is unchanged.
    const { rows } = await owner.query<{ id: string }>(
      `INSERT INTO guest (organisation_id, name, first_name, email, phone)
       VALUES ($1, 'Wim Wit', 'Wim', 'wim@example.test', '+31612345203') RETURNING id`,
      [r.scope.organisationId],
    );
    await owner.query(
      `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at, email_key, phone_key)
       VALUES ($1, $2, 'marketing', true, 'staff', '2026-09-01T10:00:00Z', (SELECT consent_email_key(email_key) FROM guest WHERE id = $2), (SELECT consent_phone_key(phone) FROM guest WHERE id = $2))`,
      [r.scope.organisationId, rows[0]!.id],
    );
    const event = await consentIds(r);
    const uma = event('uma@example.test', 'marketing');
    const vera = event('vera@example.test', 'marketing_sms');
    const wim = event('wim@example.test', 'marketing');

    // The snapshot was taken on the consent event each one was sent on; the batch checks the consent again.
    const campaign = await sendingCampaign(r, 'sms');
    for (const consent of [uma, vera, wim]) await pendingRecipient(r, campaign, consent.guest_id, consent.id);
    expect(await runBatch(r, campaign)).toMatchObject({ queued: 2, skipped: 1 });
    expect(await recipients(campaign)).toEqual({
      [uma.guest_id]: { status: 'skipped', skipReason: 'no_consent' },
      [vera.guest_id]: { status: 'queued', skipReason: null },
      [wim.guest_id]: { status: 'queued', skipReason: null },
    });
  });

  // Codex C2: a campaign scheduled before the rollback still reached the archived profiles.
  it('a rollback stops a campaign already under way: the batch and the final send skip archived profiles', async () => {
    const { r } = await withAnna();
    const job = await ready(r, WITH_CONSENT);
    await requestCommit(r, job);
    expect(await commits.runCommit(r.scope, job.id)).toBe('committed');
    const event = await consentIds(r);
    const bram = event('bram@example.test', 'marketing');
    const hanna = event('hanna@example.test', 'marketing');

    // Hanna's e-mail is queued before the rollback; Bram is still pending when it runs.
    const campaign = await sendingCampaign(r, 'email');
    await pendingRecipient(r, campaign, hanna.guest_id, hanna.id);
    expect(await runBatch(r, campaign)).toMatchObject({ queued: 1, skipped: 0 });
    const { rows } = await owner.query<{ id: string }>(
      `SELECT n.id FROM notification n JOIN marketing_recipient m ON m.id = n.marketing_recipient_id
       WHERE m.campaign_id = $1 AND m.guest_id = $2`,
      [campaign, hanna.guest_id],
    );
    const notification = rows[0]!.id;
    // The batch finished the campaign; it sends on with Bram (as a re-evaluated automation run does).
    await pendingRecipient(r, campaign, bram.guest_id, bram.id);
    await owner.query(
      `UPDATE marketing_campaign SET status = 'sending', finished_at = NULL, next_batch_at = $2 WHERE id = $1`,
      [campaign, clock.now()],
    );

    expect((await sendRollback(r, await getJob(r, job.id), 'Wrong file')).status).toBe(202);
    expect(await commits.runRollback(r.scope, job.id)).toBe('rolled_back');
    expect((await getJob(r, job.id)).rollback).toMatchObject({ reverted: 6, skipped: 0 });

    // The batch leaves Bram out; the queued e-mail to Hanna is not sent.
    expect(await runBatch(r, campaign)).toMatchObject({ queued: 0, skipped: 1 });
    expect((await recipients(campaign))[bram.guest_id]).toEqual({ status: 'skipped', skipReason: 'no_consent' });
    const transport = new FakeMailTransport();
    const sender = new NotificationSender(worker, transport, {
      publicBaseUrl: PUBLIC_BASE_URL,
      now: () => clock.now(),
      encryptionKey: TEST_ENCRYPTION_KEY,
    });
    expect(await sender.deliver(r.scope, notification, 1)).toBe('skipped');
    expect(transport.sent).toEqual([]);
    const { rows: sent } = await owner.query<{ status: string; skip_reason: string }>(
      `SELECT status, skip_reason FROM notification WHERE id = $1`,
      [notification],
    );
    expect(sent[0]).toEqual({ status: 'skipped', skip_reason: 'stale' });
  });
});
