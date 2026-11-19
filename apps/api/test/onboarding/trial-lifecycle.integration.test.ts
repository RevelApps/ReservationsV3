import { Writable } from 'node:stream';
import type { INestApplication } from '@nestjs/common';
import {
  createDatabase,
  type Database,
  EmailDelivery,
  memoryObjectStore,
  type ObjectStore,
  trialLifecycle,
  type TrialLifecycleConfig,
} from '@guestit/backend';
import { Me, PublicLocation, PublicReservationResult } from '@guestit/contracts';
import { createLogger } from '@guestit/observability/node';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { createStaff, errorOf, PASSWORD } from '../support/auth-client';
import { grant, grantPlatform, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp, TestCaptcha } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { startTestJobs } from '../support/test-jobs';
import { APP_BASE_URL, FakeMailTransport } from '../support/test-worker';
import { newReservation } from '../files/attachments-setup';
import { png } from '../../src/modules/files/test-files';
import { alertSignal } from '../support/alerts';

// Block B28b against a real database (FEAT-002 ONB-008; decisions B5, B9;
// register DR-81 b, DR-83): the hourly sweep moves a trial to grace,
// read-only and deletion-due on a controlled clock and sends each notice
// once; read-only refuses staff changes and new public bookings but keeps
// reads, exports and guest cancellation; a conversion restores everything;
// deletion runs only with its switch and removes every tenant row of that
// organisation, keeping a tombstone; nothing of another organisation moves.

const DAY = 86_400_000;
const START = new Date('2026-09-20T10:00:00.000Z');
const clock = new FakeClock(START);
const at = (days: number) => new Date(START.getTime() + days * DAY);

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let db: Database;
let jobs: Awaited<ReturnType<typeof startTestJobs>>;
const mail = new FakeMailTransport();
let delivery: EmailDelivery;
const logs: string[] = [];
const logger = createLogger({
  service: 'worker',
  level: 'info',
  destination: new Writable({
    write(chunk, _encoding, done) {
      logs.push(String(chunk));
      done();
    },
  }),
});
let ips = 0;
const freshIp = () => `198.51.100.${(ips += 1)}`;

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  process.env.PUBLIC_BOOKING_BASE_URL = 'https://reserve.test.invalid/';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, captcha: new TestCaptcha() });
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  db = createDatabase(tdb.appUrl, { maxConnections: 2 });
  jobs = await startTestJobs(tdb.appUrl);
  delivery = new EmailDelivery(db, mail, { appBaseUrl: APP_BASE_URL, now: () => sweepNow });
}, 180_000);

afterAll(async () => {
  delete process.env.TRUST_PROXY;
  delete process.env.PUBLIC_BOOKING_BASE_URL;
  await jobs?.stop();
  await db?.destroy();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

const OFF: TrialLifecycleConfig = { delete: false, purgeRegistrations: false };
// The sweep runs at its own instant; the api's clock stays at START so the staff sessions stay valid.
let sweepNow = START;
const sweep = (days: number, config: TrialLifecycleConfig = OFF, files: ObjectStore | null = null) => {
  sweepNow = at(days);
  return trialLifecycle(db, jobs.jobs, config, sweepNow, logger, files);
};

/** Makes a restaurant a trial verified at START (the dates of decisions B5, B9). */
async function asTrial(organisationId: string) {
  await owner.query(
    `UPDATE trial_state SET state = 'trial', verified_at = $2, trial_ends_at = $3, grace_ends_at = $4,
       deletion_due_at = $5, notices = '{}' WHERE organisation_id = $1`,
    [organisationId, START, at(30), at(37), at(127)],
  );
}

const trialOf = async (organisationId: string) =>
  (
    await owner.query<{ state: string; notices: Record<string, string>; version: number }>(
      'SELECT state, notices, version FROM trial_state WHERE organisation_id = $1',
      [organisationId],
    )
  ).rows[0]!;

async function deliverAll() {
  const before = mail.sent.length;
  const { rows } = await owner.query<{ id: string }>(
    'SELECT id FROM email_outbox WHERE sent_at IS NULL AND discarded_at IS NULL ORDER BY created_at, id',
  );
  for (const row of rows) await delivery.deliver(row.id);
  return mail.sent.slice(before);
}

async function emailOf(userId: string) {
  return (await owner.query<{ email: string }>('SELECT email FROM user_ WHERE id = $1', [userId])).rows[0]!.email;
}

function publicClient(ip = freshIp()) {
  const server = () => request(app.getHttpServer());
  return {
    get: (path: string) => server().get(path).set('X-Forwarded-For', ip),
    post: (path: string, body: object) => server().post(path).set('X-Forwarded-For', ip).set(idempotency()).send(body),
  };
}

const booking = (name: string, email: string) => ({
  date: '2026-09-25',
  time: '19:00',
  partySize: 2,
  language: 'nl',
  guest: { name, email, phone: '+31 6 1234 5678' },
});

describe('the lifecycle of a trial on a controlled clock', () => {
  let r: Restaurant;
  let slug: string;
  let manageToken: string;

  beforeAll(async () => {
    r = await restaurant(app, 'trial-life');
    slug = 'pub-trial-life';
    await asTrial(r.scope.organisationId);
    const booked = await publicClient().post(
      `/public/book/${slug}/reservations`,
      booking('Eva Gast', 'eva@test.invalid'),
    );
    expect(booked.status).toBe(201);
    manageToken = PublicReservationResult.parse(booked.body).reservation.manageUrl.split('/').pop()!;
  });

  it('day 10: nothing happens; day 23: the ending notice goes once to each organisation admin, in their language', async () => {
    await sweep(10);
    expect(await trialOf(r.scope.organisationId)).toMatchObject({ state: 'trial', notices: {} });

    await sweep(23);
    await sweep(23); // a second run in the same hour sends nothing more
    const trial = await trialOf(r.scope.organisationId);
    expect(trial.state).toBe('trial');
    expect(Object.keys(trial.notices)).toEqual(['trial_ending']);
    const sent = await deliverAll();
    const adminEmail = await emailOf(r.adminId);
    const mine = sent.filter((m) => m.to === adminEmail);
    expect(mine).toHaveLength(1);
    expect(mine[0]!.subject).toContain('Restaurant trial-life');
    // 20 October 2026 in the location's zone; the admin's language decides the words.
    expect(mine[0]!.text).toMatch(/20 oktober 2026|20 October 2026/);
    const audit = await owner.query(
      `SELECT action FROM audit_event WHERE organisation_id = $1 AND action LIKE 'trial.%' ORDER BY occurred_at`,
      [r.scope.organisationId],
    );
    expect(audit.rows.map((row) => row.action)).toEqual(['trial.notice_sent']);
  });

  it('day 30: grace keeps full access; day 37: read-only', async () => {
    await sweep(30);
    expect((await trialOf(r.scope.organisationId)).state).toBe('grace');
    const zone = await r.admin.send(
      'post',
      r.path('/zones'),
      { name: 'Terras', sortOrder: 9 },
      { headers: idempotency() },
    );
    expect(zone.status).toBe(201);
    const graceMail = (await deliverAll()).filter((m) => m.subject.includes('7'));
    expect(graceMail.length).toBeGreaterThan(0);

    await sweep(37);
    expect((await trialOf(r.scope.organisationId)).state).toBe('read_only');
    expect((await deliverAll()).map((m) => m.subject).join()).toMatch(/alleen leesbaar|read-only/);
    const actions = (
      await owner.query(
        `SELECT action FROM audit_event WHERE organisation_id = $1 AND action IN ('trial.grace_started','trial.read_only_started')`,
        [r.scope.organisationId],
      )
    ).rows.map((row) => row.action);
    expect(actions.sort()).toEqual(['trial.grace_started', 'trial.read_only_started']);
  });

  it('read-only: staff read and export, every change is 403 TRIAL_READ_ONLY, the session’s own routes stay open', async () => {
    expect((await r.admin.send('get', r.path('/zones'))).status).toBe(200);
    const refused = await r.admin.send(
      'post',
      r.path('/zones'),
      { name: 'Kelder', sortOrder: 10 },
      { headers: idempotency() },
    );
    expect(refused.status).toBe(403);
    expect(errorOf(refused).code).toBe('TRIAL_READ_ONLY');
    const me = Me.parse((await r.admin.send('get', '/me')).body);
    expect(me.trials?.[0]).toMatchObject({ state: 'read_only' });
    // Own language: a session route, not a tenant change.
    expect((await r.admin.send('put', '/auth/locale', { locale: 'en' })).status).toBeLessThan(300);

    const email = await emailOf(r.adminId);
    const stepped = await signIn(app, email, { stepUp: true });
    const exported = await stepped.send('get', `/orgs/${r.scope.organisationId}/export`);
    expect(exported.status).toBe(200);
    expect(exported.headers['content-type']).toBe('application/zip');
    expect(exported.headers['content-disposition']).toMatch(/^attachment; filename="[a-z0-9-]+-2026-09-20\.zip"$/);
    expect(exported.headers['cache-control']).toBe('no-store');
  });

  it('read-only: the booking page says closed, holds and bookings are refused, a guest can still cancel', async () => {
    const guest = publicClient();
    const page = PublicLocation.parse((await guest.get(`/public/book/${slug}`)).body);
    expect(page.bookingClosed).toBe(true);
    const hold = await guest.post(`/public/book/${slug}/holds`, { date: '2026-11-02', time: '19:00', partySize: 2 });
    expect(hold.status).toBe(403);
    expect(errorOf(hold).code).toBe('PUBLIC_BOOKING_CLOSED');
    const book = await guest.post(`/public/book/${slug}/reservations`, booking('Nieuw', 'nieuw@test.invalid'));
    expect(errorOf(book).code).toBe('PUBLIC_BOOKING_CLOSED');
    // The reservation made during the trial still stands (never moved or cancelled automatically).
    const status = await owner.query<{ booking_status: string }>(
      'SELECT booking_status FROM reservation WHERE organisation_id = $1',
      [r.scope.organisationId],
    );
    expect(status.rows.map((row) => row.booking_status)).toEqual(['confirmed']);
  });

  it('day 127 with deletion off: deletion-due, only reported, nothing removed', async () => {
    const before = await owner.query('SELECT count(*) AS n FROM reservation WHERE organisation_id = $1', [
      r.scope.organisationId,
    ]);
    const result = await sweep(127);
    expect(result).toMatchObject({ deletionDue: 1, deleted: 0 });
    expect((await trialOf(r.scope.organisationId)).state).toBe('deletion_scheduled');
    const after = await owner.query('SELECT count(*) AS n FROM reservation WHERE organisation_id = $1', [
      r.scope.organisationId,
    ]);
    expect(after.rows[0].n).toBe(before.rows[0].n);
    const report = logs.map((line) => JSON.parse(line)).find((line) => line.operation === 'trial.deletion');
    expect(report).toMatchObject({ outcome: 'reported', organisationId: r.scope.organisationId });
    expect(report.tables.reservation).toBe(1);
    // No deletion notices while deletion is off (DR-83 b).
    expect(Object.keys((await trialOf(r.scope.organisationId)).notices)).not.toContain('deletion_30');
    // A guest can still cancel through the manage link.
    const cancel = await publicClient().post(`/manage/${manageToken}/cancel`, {});
    expect(cancel.status, JSON.stringify(cancel.body)).toBeLessThan(300);
  });

  it('a platform_admin converts from deletion-due: changes and online booking return at once', async () => {
    const admin = await createStaff(app);
    await grantPlatform(owner, admin.id, 'platform_admin', { grantedAt: new Date(clock.now().getTime() - 60_000) });
    const platform = await signIn(app, admin.email, { stepUp: true });
    const { version } = await trialOf(r.scope.organisationId);
    const converted = await platform.send(
      'post',
      `/admin/organisations/${r.scope.organisationId}/convert`,
      { version },
      { headers: idempotency() },
    );
    expect(converted.status).toBe(200);
    expect(converted.body.trial.state).toBe('active');
    const zone = await r.admin.send(
      'post',
      r.path('/zones'),
      { name: 'Kelder', sortOrder: 10 },
      { headers: idempotency() },
    );
    expect(zone.status).toBe(201);
    expect(PublicLocation.parse((await publicClient().get(`/public/book/${slug}`)).body).bookingClosed).toBe(false);
    // The sweep leaves a customer alone.
    expect(await sweep(200)).toMatchObject({ moved: 0, notices: 0, deletionDue: 0 });
  });
});

describe('notices', () => {
  it('a notice queued before the conversion is discarded, not sent', async () => {
    const r = await restaurant(app, 'trial-conv');
    await asTrial(r.scope.organisationId);
    await sweep(23);
    await owner.query(
      `UPDATE trial_state SET state = 'active', converted_at = $2, converted_by = $3 WHERE organisation_id = $1`,
      [r.scope.organisationId, at(23), r.adminId],
    );
    const sent = await deliverAll();
    const notices = sent.filter(
      (m) => m.subject.includes('trial-conv') && !/^(Uitnodiging|Invitation)/.test(m.subject),
    );
    expect(notices.map((m) => m.subject)).toEqual([]);
    const { rows } = await owner.query<{ discard_reason: string }>(
      'SELECT discard_reason FROM email_outbox WHERE organisation_id = $1',
      [r.scope.organisationId],
    );
    expect(rows.map((row) => row.discard_reason)).toEqual(['trial_converted']);
  });

  it('with deletion switched on, the 30- and 7-day deletion notices go out once each', async () => {
    const r = await restaurant(app, 'trial-notice');
    await asTrial(r.scope.organisationId);
    const ON = { delete: true, purgeRegistrations: false };
    const mails: Awaited<ReturnType<typeof deliverAll>> = [];
    for (const day of [40, 97, 98, 120]) {
      await sweep(day, ON);
      mails.push(...(await deliverAll()));
    }
    const notices = Object.keys((await trialOf(r.scope.organisationId)).notices).sort();
    expect(notices).toEqual(['deletion_30', 'deletion_7', 'grace_started', 'read_only_started', 'trial_ending']);
    const deletion = mails.filter((m) => m.subject.includes('trial-notice') && /verwijderd|deleted/.test(m.subject));
    expect(deletion).toHaveLength(2);
    expect(deletion[0]!.text).toMatch(/\b30\b/);
    expect(deletion[1]!.text).toMatch(/\b7\b/);
  });
});

describe('deletion (DR-83 d; only with TRIAL_DELETION=on)', () => {
  it('the function refuses an organisation that is not due, even when asked to execute', async () => {
    const r = await restaurant(app, 'trial-early');
    await asTrial(r.scope.organisationId);
    await expect(
      db.transaction().execute((trx) =>
        trx.executeQuery(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          { sql: 'SELECT * FROM app_trial_delete($1, $2, true)', parameters: [r.scope.organisationId, at(500)] } as any,
        ),
      ),
    ).rejects.toThrow(/not due for deletion/);
  });

  it('removes every tenant row and the accounts that belong only to it, keeps a tombstone; other organisations untouched', async () => {
    const doomed = await restaurant(app, 'trial-doomed');
    const other = await restaurant(app, 'trial-other');
    await asTrial(doomed.scope.organisationId);
    // A colleague who also works for the other organisation keeps the account.
    const shared = await createStaff(app);
    await grant(app, shared.id, { organisationId: doomed.scope.organisationId }, 'organisation_admin');
    await grant(app, shared.id, { organisationId: other.scope.organisationId }, 'organisation_admin');
    const booked = await publicClient().post(
      '/public/book/pub-trial-doomed/reservations',
      booking('Wim Weg', 'wim@test.invalid'),
    );
    expect(booked.status).toBe(201);
    await publicClient().post('/public/book/pub-trial-other/reservations', booking('Olga Blijf', 'olga@test.invalid'));
    const doomedAdminEmail = await emailOf(doomed.adminId);

    const tables = (
      await owner.query<{ table_name: string }>(
        `SELECT c.relname AS table_name FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND a.attname = 'organisation_id' AND NOT a.attisdropped
           AND c.relkind IN ('r','p') AND NOT c.relispartition AND c.relname NOT IN ('organisation','trial_state')`,
      )
    ).rows.map((row) => row.table_name);
    const countAll = async (organisationId: string) => {
      const counts: Record<string, number> = {};
      for (const table of tables) {
        const { rows } = await owner.query(`SELECT count(*)::int AS n FROM "${table}" WHERE organisation_id = $1`, [
          organisationId,
        ]);
        if (rows[0].n > 0) counts[table] = rows[0].n;
      }
      return counts;
    };
    const otherBefore = await countAll(other.scope.organisationId);
    const doomedBefore = await countAll(doomed.scope.organisationId);
    expect(doomedBefore.reservation).toBe(1);
    expect(doomedBefore.guest).toBe(1);
    expect(doomedBefore.membership).toBeGreaterThanOrEqual(2);

    // With the switch off: reported, nothing removed.
    await sweep(130);
    expect(await countAll(doomed.scope.organisationId)).toEqual(await countAll(doomed.scope.organisationId));
    expect((await countAll(doomed.scope.organisationId)).reservation).toBe(1);

    // Every trial past its date is deleted in this sweep (earlier tests' trials too); the doomed one among them.
    const result = await sweep(131, { delete: true, purgeRegistrations: false });
    expect(result.deleted).toBeGreaterThanOrEqual(1);
    expect(await countAll(doomed.scope.organisationId)).toEqual({});
    expect(await countAll(other.scope.organisationId)).toEqual({
      ...otherBefore,
      // The shared colleague's other membership is untouched; nothing else of the other organisation moved.
    });

    const tomb = (
      await owner.query('SELECT name, slug, archived_at FROM organisation WHERE id = $1', [doomed.scope.organisationId])
    ).rows[0];
    expect(tomb.name).toBe('Deleted organisation');
    expect(tomb.slug).toMatch(/^deleted-[0-9a-f]{20}$/);
    expect(tomb.archived_at).not.toBeNull();
    expect((await trialOf(doomed.scope.organisationId)).state).toBe('deleted');

    expect((await owner.query('SELECT 1 FROM user_ WHERE id = $1', [doomed.adminId])).rowCount).toBe(0);
    expect((await owner.query('SELECT 1 FROM user_ WHERE id = $1', [shared.id])).rowCount).toBe(1);
    expect(
      (await request(app.getHttpServer()).post('/auth/login').send({ email: doomedAdminEmail, password: PASSWORD }))
        .status,
    ).toBe(401);

    const audit = (
      await owner.query<{ action: string; after_json: Record<string, unknown> }>(
        `SELECT action, after_json FROM platform_audit_event WHERE entity_id = $1 AND action = 'trial.deleted'`,
        [doomed.scope.organisationId],
      )
    ).rows;
    expect(audit).toHaveLength(1);
    const text = JSON.stringify(audit[0]!.after_json);
    expect(text).toContain('"reservation":1');
    // Counts only: no name, email or phone of anyone.
    for (const personal of ['Wim', 'wim@test.invalid', doomedAdminEmail, 'trial-doomed'])
      expect(text).not.toContain(personal);

    // The public page is gone (slug blanked) and a later sweep leaves the tombstone alone.
    expect((await publicClient().get('/public/book/pub-trial-doomed')).status).toBe(404);
    expect(await sweep(400, { delete: true, purgeRegistrations: false })).toMatchObject({ deleted: 0 });
  });
});

describe('deletion of attachment files (block B30; DR-83 interpretation 11)', () => {
  it('removes the files from both storage areas before the rows; without storage configured it refuses and keeps everything', async () => {
    const doomed = await restaurant(app, 'trial-files');
    await asTrial(doomed.scope.organisationId);
    const reservationId = await newReservation(doomed);
    const files = memoryObjectStore();
    const keys: string[] = [];
    for (const [n, status] of [
      [1, 'clean'],
      [2, 'quarantined'],
    ] as const) {
      const key = `org/${doomed.scope.organisationId}/loc/${doomed.scope.locationId}/res/${reservationId}/file-${n}`;
      keys.push(key);
      await files.put(status === 'clean' ? 'clean' : 'quarantine', key, png(n), 'image/png');
      await owner.query(
        `INSERT INTO reservation_attachment (organisation_id, location_id, reservation_id, filename, content_type,
           size_bytes, sha256, storage_key, scan_status, created_at)
         VALUES ($1, $2, $3, 'f.png', 'image/png', 100, lpad(to_hex($5::int), 64, '0'), $4, $6, now())`,
        [doomed.scope.organisationId, doomed.scope.locationId, reservationId, key, n, status],
      );
    }
    const rows = async (table: 'reservation' | 'reservation_attachment') =>
      (
        await owner.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE organisation_id = $1`, [
          doomed.scope.organisationId,
        ])
      ).rows[0]!.n;
    const kept = memoryObjectStore();
    await kept.put('clean', 'org/someone-else/file', png(3), 'image/png');

    // Without object storage the organisation is not deleted: the job fails, and is retried.
    await expect(sweep(410, { delete: true, purgeRegistrations: false })).rejects.toThrow(/failed for 1/);
    expect(alertSignal('trial-lifecycle-failed', logs).fires).toBe(true); // block B26 (DR-109)
    expect(await rows('reservation_attachment')).toBe(2);
    expect((await trialOf(doomed.scope.organisationId)).state).toBe('deletion_scheduled');

    for (const [key, object] of kept.objects) files.objects.set(key, object);
    const result = await sweep(411, { delete: true, purgeRegistrations: false }, files);
    expect(result.deleted).toBe(1);
    for (const key of keys) {
      expect(await files.exists('clean', key)).toBe(false);
      expect(await files.exists('quarantine', key)).toBe(false);
    }
    expect(files.objects.has('clean:org/someone-else/file')).toBe(true);
    expect(await rows('reservation_attachment')).toBe(0);
    expect(await rows('reservation')).toBe(0);
    expect((await trialOf(doomed.scope.organisationId)).state).toBe('deleted');
  });
});

describe('stale sign-ups (DR-81 interpretation 12)', () => {
  it('are counted after 30 days and removed only with REGISTRATION_PURGE=on', async () => {
    await owner.query(
      `INSERT INTO registration (email, name, locale, password_hash, restaurant_name, town, country, timezone,
         token_hash, expires_at, created_at)
       SELECT 'stale-' || g || '@test.invalid', 'Stale', 'nl', 'x', 'Stale ' || g, 'Dorp', 'NL', 'Europe/Amsterdam',
         decode(md5('h' || g), 'hex'), $1::timestamptz + interval '1 day', $1::timestamptz
       FROM generate_series(1, 2) g`,
      [at(-40)],
    );
    const counted = await sweep(0);
    expect(counted.staleRegistrations).toBeGreaterThanOrEqual(2);
    expect(Number((await owner.query(`SELECT count(*) AS n FROM registration WHERE name = 'Stale'`)).rows[0].n)).toBe(
      2,
    );
    await sweep(0, { delete: false, purgeRegistrations: true });
    expect(Number((await owner.query(`SELECT count(*) AS n FROM registration WHERE name = 'Stale'`)).rows[0].n)).toBe(
      0,
    );
  });
});
