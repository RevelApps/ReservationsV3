import type { INestApplication } from '@nestjs/common';
import {
  classifyRecipient,
  consentOptOuts,
  countAudience,
  createDatabase,
  type Database,
  locationGuests,
  memoryObjectStore,
  type NotificationPlanner,
  sendCampaignBatch,
  smsOptedOut,
  withTenantContext,
} from '@guestit/backend';
import type { Logger } from '@guestit/observability/node';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ImportCommitService } from '../../src/modules/import/import-commit.service';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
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
      `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at, email_key, phone_key)
       VALUES ($1, $2, $3, $4, $5, $6, (SELECT consent_email_key(email_key) FROM guest WHERE id = $2), (SELECT consent_phone_key(phone) FROM guest WHERE id = $2))`,
      [r.scope.organisationId, rows[0]!.id, event.kind, event.granted, event.source, event.at],
    );
  }
  return rows[0]!.id;
}

describe('finding 3: a rolled-back SMS yes on an archived profile', () => {
  // DB-heavy integration test; under CI load up to ~16 s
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
  }, 30_000);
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

  // DB-heavy integration test; under CI load up to ~16 s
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
  }, 30_000);

  // DB-heavy integration test; under CI load up to ~16 s
  it('an opt-out of the guest between the rollback and the re-import wins', async () => {
    const r = await restaurant(app, 'codex2-3-reimport-optout');
    try {
      const first = await imported(r, FILE, MAPPINGS);
      await rolledBack(r, first.id);
      // The guest unsubscribes through the link of an earlier e-mail (the archived profile): after the rollback.
      await owner.query(
        `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at, email_key, phone_key)
         SELECT organisation_id, id, 'marketing', false, 'unsubscribe', $2, consent_email_key(email_key), consent_phone_key(phone) FROM guest
          WHERE organisation_id = $1 AND name = 'Mila Nieuw'`,
        [r.scope.organisationId, clock.now()],
      );
      const again = await imported(r, FILE, MAPPINGS, { confirmDuplicate: true });
      expect(await grants(again.id)).toEqual(['marketing_sms']);
    } finally {
      clock.advance(-7_200_000);
    }
  }, 30_000);
});

const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined } as unknown as Logger;

/** The profile of an import, with its location row (a guest of the location, as a booking would leave it). */
async function profileOf(r: Restaurant, name: string): Promise<string> {
  const { rows } = await owner.query<{ id: string }>(
    `SELECT id FROM guest WHERE organisation_id = $1 AND name = $2 AND archived_at IS NULL`,
    [r.scope.organisationId, name],
  );
  const id = rows[0]!.id;
  await owner.query(
    `INSERT INTO guest_location_data (organisation_id, location_id, guest_id, visits, tags)
     SELECT $1, $2, $3, 1, '{}'
     WHERE NOT EXISTS (SELECT 1 FROM guest_location_data WHERE location_id = $2 AND guest_id = $3)`,
    [r.scope.organisationId, r.scope.locationId, id],
  );
  return id;
}

/** A finished visit of the guest at the location on a local business date. */
async function visit(r: Restaurant, guestId: string, date: string) {
  await owner.query(
    `INSERT INTO reservation (organisation_id, location_id, start_at, business_date, time_zone, duration_min,
                              party_size, zone_id, booking_status, visit_status, channel, source, guest_id,
                              seated_at, left_at, arrived_at, guest_name)
     VALUES ($1, $2, ($3::date + time '19:00') AT TIME ZONE 'Europe/Amsterdam', $3::date, 'Europe/Amsterdam', 90,
             2, $4, 'confirmed', 'done', 'counter', 'phone', $5,
             ($3::date + time '19:00') AT TIME ZONE 'Europe/Amsterdam',
             ($3::date + time '20:30') AT TIME ZONE 'Europe/Amsterdam',
             ($3::date + time '19:00') AT TIME ZONE 'Europe/Amsterdam', 'Gast')`,
    [r.scope.organisationId, r.scope.locationId, date, r.kamer.id, guestId],
  );
}

/** The consent decision of the audience reader for one guest of the location. */
async function decide(r: Restaurant, guestId: string, channel: 'email' | 'sms', softOptIn = false) {
  return withTenantContext(worker, r.scope, async (trx) => {
    const guest = (await locationGuests(trx, r.scope.organisationId, r.scope.locationId)).find(
      (g) => g.id === guestId,
    )!;
    return classifyRecipient(guest, softOptIn, clock.now(), channel);
  });
}

describe('finding 1: an e-mail opt-out on another profile, on the campaign side', () => {
  // DB-heavy integration test; under CI load up to ~16 s
  it('a new profile with an opted-out address is unsubscribed in the count, the snapshot and the batch (soft opt-in on)', async () => {
    const r = await restaurant(app, 'codex2-1-campaign');
    const org = r.scope.organisationId;
    await owner.query(`INSERT INTO marketing_settings (organisation_id, soft_opt_in) VALUES ($1, true)`, [org]);
    // Profile A opted out of marketing e-mail in June, and was archived later.
    await seeded(
      r,
      { name: 'Piet Oud', email: 'piet@example.test', archived: true },
      {
        kind: 'marketing',
        granted: false,
        source: 'unsubscribe',
        at: '2026-06-01T10:00:00Z',
      },
    );
    // The import creates B with the address and an undated yes: suppressed (consent_opted_out).
    const job = await imported(r, ['Naam;E-mail;Nieuwsbrief', 'Piet Nieuw;piet@example.test;ja'].join('\n'), [
      ['Naam', 'guest.name'],
      ['E-mail', 'guest.email'],
      ['Nieuwsbrief', 'guest.marketingConsent'],
    ]);
    const b = await profileOf(r, 'Piet Nieuw');
    expect((await owner.query(`SELECT 1 FROM consent_event WHERE guest_id = $1`, [b])).rowCount).toBe(0);
    const causes = await owner.query<{ causes: string[] }>(
      `SELECT causes FROM import_record WHERE import_job_id = $1`,
      [job.id],
    );
    expect(causes.rows[0]!.causes).toContain('consent_opted_out');
    // B came within the last 24 months: soft opt-in would apply to a profile without any event.
    await visit(r, b, '2026-11-01');

    // The audience count.
    const counts = await withTenantContext(worker, r.scope, async (trx) =>
      countAudience(await locationGuests(trx, org, r.scope.locationId), {}, true, clock.now()),
    );
    expect(counts).toMatchObject({ matched: 1, reachable: 0, softOptIn: 0, leftOut: { unsubscribed: 1 } });

    // The campaign: the snapshot of a scheduled one, and the check at send of one whose snapshot was taken before.
    const planned: string[] = [];
    const planner = {
      marketing: async (_trx: unknown, _tenant: unknown, input: { marketingRecipientId: string }) => {
        planned.push(input.marketingRecipientId);
      },
    } as unknown as NotificationPlanner;
    const campaign = async (status: 'scheduled' | 'sending') =>
      (
        await owner.query<{ id: string }>(
          `INSERT INTO marketing_campaign (organisation_id, location_id, name, status, default_language, scheduled_at,
                                           next_batch_at, started_at)
           VALUES ($1, $2, 'Winter', $3, 'nl', $4, $4, $5) RETURNING id`,
          [
            org,
            r.scope.locationId,
            status,
            '2026-12-20T09:00:00Z',
            status === 'sending' ? '2026-12-20T09:00:00Z' : null,
          ],
        )
      ).rows[0]!.id;
    const scheduled = await campaign('scheduled');
    await sendCampaignBatch(worker, planner, r.scope, scheduled, clock.now(), quiet);
    const sending = await campaign('sending');
    await owner.query(
      `INSERT INTO marketing_recipient (organisation_id, location_id, campaign_id, guest_id, language, basis, status)
       VALUES ($1, $2, $3, $4, 'nl', 'soft_opt_in', 'pending')`,
      [org, r.scope.locationId, sending, b],
    );
    await sendCampaignBatch(worker, planner, r.scope, sending, clock.now(), quiet);
    const recipients = await owner.query<{ campaign_id: string; status: string; skip_reason: string | null }>(
      `SELECT campaign_id, status, skip_reason FROM marketing_recipient WHERE guest_id = $1 ORDER BY campaign_id`,
      [b],
    );
    expect(recipients.rows).toEqual(
      [scheduled, sending].sort().map((id) => ({ campaign_id: id, status: 'skipped', skip_reason: 'unsubscribed' })),
    );
    expect(planned).toEqual([]);
  }, 30_000);
});

describe('finding 2: a changed contact withdraws the consent of its channel', () => {
  const put = async (r: Restaurant, id: string, body: Record<string, unknown>) => {
    const { rows } = await owner.query<{ version: number; name: string }>(
      `SELECT version, name FROM guest WHERE id = $1`,
      [id],
    );
    const res = await r.admin.send(
      'put',
      `/orgs/${r.scope.organisationId}/guests/${id}`,
      { name: rows[0]!.name, version: rows[0]!.version, ...body },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  };

  // DB-heavy integration test; under CI load up to ~16 s
  it('an imported SMS yes for number A does not follow the guest to number B; an e-mail yes not to a new address', async () => {
    const r = await restaurant(app, 'codex2-2-contact');
    await imported(
      r,
      [
        'Naam;E-mail;Telefoon;Nieuwsbrief;Datum nieuwsbrief;SMS;Datum SMS',
        'Lot Nieuw;lot@example.test;+31612345002;ja;2026-08-01 10:00;ja;2026-08-01 10:00',
      ].join('\n'),
      [
        ['Naam', 'guest.name'],
        ['E-mail', 'guest.email'],
        ['Telefoon', 'guest.phone'],
        ['Nieuwsbrief', 'guest.marketingConsent'],
        ['Datum nieuwsbrief', 'guest.marketingConsentAt'],
        ['SMS', 'guest.smsConsent'],
        ['Datum SMS', 'guest.smsConsentAt'],
      ],
    );
    const lot = await profileOf(r, 'Lot Nieuw');
    expect(await decide(r, lot, 'sms')).toMatchObject({ send: true });
    expect(await decide(r, lot, 'email')).toMatchObject({ send: true });

    // Staff change the phone: the SMS yes was given for number A.
    await put(r, lot, { email: 'lot@example.test', phone: '+31612345003' });
    expect(await decide(r, lot, 'sms')).toMatchObject({ send: false });
    // The e-mail consent is the other channel's: it stays.
    expect(await decide(r, lot, 'email')).toMatchObject({ send: true });

    // Staff change the address: the e-mail yes was given for the old one.
    await put(r, lot, { email: 'lot.nieuw@example.test', phone: '+31612345003' });
    expect(await decide(r, lot, 'email')).toMatchObject({ send: false });
    const events = await owner.query<{ kind: string; granted: boolean; source: string }>(
      `SELECT kind, granted, source FROM consent_event WHERE guest_id = $1 ORDER BY occurred_at, id`,
      [lot],
    );
    expect(events.rows.slice(-2)).toEqual([
      { kind: 'marketing_sms', granted: false, source: 'contact_changed' },
      { kind: 'marketing', granted: false, source: 'contact_changed' },
    ]);
  }, 30_000);

  // DB-heavy integration test; under CI load up to ~16 s
  it('a marketing yes from any other source does not follow a changed phone either (SMS)', async () => {
    const r = await restaurant(app, 'codex2-2-any-source');
    const kim = await seeded(
      r,
      { name: 'Kim Staf', email: 'kim@example.test', phone: '+31612345002' },
      {
        kind: 'marketing',
        granted: true,
        source: 'booking',
        at: '2026-08-01T10:00:00Z',
      },
    );
    await profileOf(r, 'Kim Staf');
    expect(await decide(r, kim, 'sms')).toMatchObject({ send: true });
    await put(r, kim, { email: 'kim@example.test', phone: '+31612345003' });
    expect(await decide(r, kim, 'sms')).toMatchObject({ send: false });
    expect(await decide(r, kim, 'email')).toMatchObject({ send: true });
    // Filling an empty contact or changing only the case of the address is no change: nothing is withdrawn.
    const before = (await owner.query(`SELECT 1 FROM consent_event WHERE guest_id = $1`, [kim])).rowCount;
    await put(r, kim, { email: 'KIM@example.test', phone: '+31612345003' });
    expect((await owner.query(`SELECT 1 FROM consent_event WHERE guest_id = $1`, [kim])).rowCount).toBe(before);
    expect(await decide(r, kim, 'email')).toMatchObject({ send: true });
  }, 30_000);
});
