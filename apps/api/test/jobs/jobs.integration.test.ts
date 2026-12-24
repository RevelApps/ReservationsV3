import type { INestApplication } from '@nestjs/common';
import { JobQueue } from '@guestit/backend';
import { Membership } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DATABASE } from '../../src/database/database.module';
import type { Database } from '../../src/database/database';
import { EmailOutbox } from '../../src/modules/notifications/email-outbox';
import { Browser, createStaff, PASSWORD } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { APP_BASE_URL, eventually, linkToken, startTestWorker } from '../support/test-worker';
import { alertSignal, probeSql } from '../support/alerts';

// Block B07: transactional enqueue, the job runtime and email delivery from
// the outbox (registers DR-40, DR-48), against a real database with the
// production wiring and the worker's runtime in-process.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Awaited<ReturnType<typeof startTestWorker>>;
const clock = new FakeClock();
let org: { organisationId: string; locationId: string };

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  org = await services(app).onboarding.createOrganisation(onboardingCommand('jobs-a'));
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  worker = await startTestWorker(tdb.appUrl, { now: () => clock.now() });
}, 180_000);

afterAll(async () => {
  await worker?.stop();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

const db = () => app.get<Database>(DATABASE);

async function outboxRow(id: string) {
  const { rows } = await owner.query<{
    sent_at: Date | null;
    discarded_at: Date | null;
    discard_reason: string | null;
  }>('SELECT sent_at, discarded_at, discard_reason FROM email_outbox WHERE id = $1', [id]);
  return rows[0];
}

async function jobsFor(outboxId: string) {
  const { rows } = await owner.query<{ state: string; name: string }>(
    "SELECT state::text, name FROM pgboss.job WHERE data->'payload'->>'outboxId' = $1",
    [outboxId],
  );
  return rows;
}

/** An outbox row written the way the api writes it, in a transaction that commits or rolls back. */
async function queueEmail(userId: string, commit: boolean): Promise<string> {
  let id = '';
  const work = db()
    .transaction()
    .execute(async (trx) => {
      await app.get(EmailOutbox).enqueue(trx, { userId, template: 'password_reset', locale: 'en' }, clock.now());
      const row = await trx
        .selectFrom('email_outbox')
        .select('id')
        .where('user_id', '=', userId)
        .orderBy('created_at', 'desc')
        .executeTakeFirstOrThrow();
      id = row.id;
      if (!commit) throw new Error('roll back');
    });
  if (commit) await work;
  else await expect(work).rejects.toThrow('roll back');
  return id;
}

describe('transactional enqueue (acceptance 5)', () => {
  it('a job enqueued in a transaction that rolls back never exists and never runs', async () => {
    const user = await createStaff(app);
    const id = await queueEmail(user.id, false);
    expect(await outboxRow(id)).toBeUndefined();
    expect(await jobsFor(id)).toEqual([]);
    // Give the worker time to (not) find anything.
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(worker.transport.to(user.email)).toEqual([]);
  });

  it('a committed job runs at least once, and running it again has no second effect', async () => {
    const user = await createStaff(app);
    const id = await queueEmail(user.id, true);
    await eventually(async () => expect((await outboxRow(id))?.sent_at).toBeInstanceOf(Date));
    expect(worker.transport.to(user.email)).toHaveLength(1);

    // Run the same delivery again, directly and through a second job for the same row.
    expect(await worker.delivery.deliver(id)).toBe('already_done');
    await db()
      .transaction()
      .execute((trx) => app.get(JobQueue).enqueue(trx, 'emailDeliver', { payload: { outboxId: id } }));
    await eventually(async () => expect((await jobsFor(id)).every((job) => job.state === 'completed')).toBe(true));
    expect(worker.transport.to(user.email)).toHaveLength(1);
    const tokens = await owner.query('SELECT 1 FROM one_time_token WHERE user_id = $1', [user.id]);
    expect(tokens.rows).toHaveLength(1);
  });
});

describe('email delivery (registers DR-40, DR-48)', () => {
  it('forgot-password end to end: the emailed link resets the password', async () => {
    const user = await createStaff(app);
    const res = await new Browser(app).send('post', '/auth/password/forgot', { email: user.email });
    expect(res.status).toBe(202);
    const message = await eventually(() => {
      const [first] = worker.transport.to(user.email);
      if (!first) throw new Error('not yet');
      return first;
    });
    expect(message.subject).toBe('Je wachtwoord opnieuw instellen');
    expect(message.text).toContain(`${APP_BASE_URL}/reset-password#token=`);
    const reset = await new Browser(app).send('post', '/auth/password/reset', {
      token: linkToken(message),
      newPassword: 'a brand new password 2026',
    });
    expect(reset.status, JSON.stringify(reset.body)).toBe(204);
    expect((await new Browser(app).login(user.email, 'a brand new password 2026')).status).toBe(200);
  });

  it('a locked account gets the lock notice, without a token', async () => {
    const user = await createStaff(app);
    for (let i = 0; i < 5; i += 1) await new Browser(app).login(user.email, 'not the password at all');
    const message = await eventually(() => {
      const [first] = worker.transport.to(user.email);
      if (!first) throw new Error('not yet');
      return first;
    });
    expect(message.subject).toBe('Je account is tijdelijk geblokkeerd');
    expect(message.text).toContain(`${APP_BASE_URL}/forgot-password`);
    expect(message.text).not.toContain('#token=');
  });

  it('an invitation names the organisation and role, and its link accepts the invitation', async () => {
    const admin = await createStaff(app);
    await grant(app, admin.id, { organisationId: org.organisationId }, 'organisation_admin');
    const browser = await signIn(app, admin.email, { stepUp: true });
    const res = await browser.send(
      'post',
      `/orgs/${org.organisationId}/users/invite`,
      { email: 'invitee-b07@test.invalid', name: 'Nieuwe Collega', roleKey: 'host', locationId: org.locationId },
      { headers: idempotency() },
    );
    expect(res.status).toBe(201);
    Membership.parse(res.body);
    const message = await eventually(() => {
      const [first] = worker.transport.to('invitee-b07@test.invalid');
      if (!first) throw new Error('not yet');
      return first;
    });
    expect(message.subject).toBe('Uitnodiging voor Restaurant jobs-a');
    expect(message.text).toContain('Hallo Nieuwe Collega,');
    expect(message.text).toContain('Jouw rol: Gastvrouw/-heer');
    expect(message.html).toContain('Welkom bij ');
    expect(message.fromName).toBe('guestit. one');
    const accepted = await new Browser(app).send('post', '/auth/invitations/accept', {
      token: linkToken(message),
      password: PASSWORD,
    });
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
  });

  it('an invitation withdrawn before sending, or a disabled account, is discarded and never sent', async () => {
    const admin = await createStaff(app);
    await grant(app, admin.id, { organisationId: org.organisationId }, 'organisation_admin');
    // Rows written directly (no job), so the test decides when delivery runs.
    const invitee = await createStaff(app, { email: 'withdrawn-b07@test.invalid' });
    const { rows: m } = await owner.query<{ id: string }>(
      `INSERT INTO membership (user_id, organisation_id, location_id, role_id, status, invited_at, revoked_at)
       SELECT $1, $2, $3, r.id, 'revoked', now(), now() FROM role r WHERE r.organisation_id IS NULL AND r.key = 'host'
       RETURNING id`,
      [invitee.id, org.organisationId, org.locationId],
    );
    const insert = async (userId: string, template: string, membershipId: string | null) =>
      (
        await owner.query<{ id: string }>(
          `INSERT INTO email_outbox (user_id, template, locale, created_at, membership_id)
           VALUES ($1, $2, 'nl', now(), $3) RETURNING id`,
          [userId, template, membershipId],
        )
      ).rows[0]!.id;
    const withdrawn = await insert(invitee.id, 'invitation', m[0]!.id);
    expect(await worker.delivery.deliver(withdrawn)).toBe('discarded');
    expect(await outboxRow(withdrawn)).toMatchObject({ sent_at: null, discard_reason: 'invitation_not_pending' });

    const disabled = await createStaff(app);
    await owner.query("UPDATE user_ SET status = 'disabled' WHERE id = $1", [disabled.id]);
    const row = await insert(disabled.id, 'password_reset', null);
    expect(await worker.delivery.deliver(row)).toBe('discarded');
    expect(await outboxRow(row)).toMatchObject({ sent_at: null, discard_reason: 'user_inactive' });
    expect(worker.transport.to(invitee.email)).toEqual([]);
    expect(worker.transport.to(disabled.email)).toEqual([]);
    const tokens = await owner.query('SELECT 1 FROM one_time_token WHERE user_id = ANY($1)', [
      [invitee.id, disabled.id],
    ]);
    expect(tokens.rows).toEqual([]);
  });

  it('a failed send rolls back: no token, the row stays pending', async () => {
    const user = await createStaff(app);
    worker.transport.refuse.add(user.email);
    const { rows } = await owner.query<{ id: string }>(
      `INSERT INTO email_outbox (user_id, template, locale, created_at) VALUES ($1, 'password_reset', 'en', now()) RETURNING id`,
      [user.id],
    );
    await expect(worker.delivery.deliver(rows[0]!.id)).rejects.toThrow(/550/);
    expect(await outboxRow(rows[0]!.id)).toMatchObject({ sent_at: null, discarded_at: null });
    expect((await owner.query('SELECT 1 FROM one_time_token WHERE user_id = $1', [user.id])).rows).toEqual([]);
  });
});

describe('retries and the dead-letter queue', () => {
  it('a job that keeps failing is retried, then dead-lettered with an alert; the email stays pending', async () => {
    // A short retry policy for this test only; restored afterwards.
    await worker.boss.updateQueue('email.deliver', { retryLimit: 2, retryDelay: 1, retryBackoff: false });
    try {
      const user = await createStaff(app);
      worker.transport.refuse.add(user.email);
      worker.reporter.captureException.mockClear();
      const id = await queueEmail(user.id, true);
      await eventually(async () => {
        const jobs = await jobsFor(id);
        expect(jobs.find((job) => job.name === 'email.deliver')?.state).toBe('failed');
        expect(jobs.find((job) => job.name === 'dead.email.deliver')?.state).toBe('completed');
      }, 30_000);
      expect(worker.reporter.captureException).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'JobDeadLettered' }),
        { operation: 'job.email.deliver.dead_letter' },
      );
      const attempts = worker.logs.filter(
        (line) => line.includes('"job failed"') && line.includes('job.email.deliver'),
      );
      expect(attempts.length).toBeGreaterThanOrEqual(3);
      // Block B26 (DR-109): the dead-letter alert fires; each failed attempt is the job-failures signal.
      expect(alertSignal('job-dead-lettered', worker.logs).fires).toBe(true);
      expect(alertSignal('job-failures', worker.logs).matching).toBeGreaterThanOrEqual(3);
      expect(await outboxRow(id)).toMatchObject({ sent_at: null, discarded_at: null });
    } finally {
      const { JOBS } = await import('@guestit/backend');
      await worker.boss.updateQueue('email.deliver', {
        retryLimit: JOBS.emailDeliver.retry.retryLimit,
        retryDelay: JOBS.emailDeliver.retry.retryDelay,
        retryBackoff: true,
      });
    }
  });
});

describe('the stuck-jobs alert (block B26; register DR-109)', () => {
  it('a job waiting more than 15 minutes past its start time is counted by the probe', async () => {
    const queue = 'b26.alert-probe';
    await worker.boss.createQueue(queue);
    const stuck = async () => (await owner.query<{ n: number }>(probeSql('jobs-stuck'))).rows[0]!.n;
    const before = await stuck();
    const id = await worker.boss.send(queue, { correlationId: 'probe' });
    try {
      expect(await stuck()).toBe(before); // just queued: not stuck
      // No worker serves this queue; its start time lies 16 minutes back.
      await owner.query("UPDATE pgboss.job SET start_after = now() - interval '16 minutes' WHERE id = $1", [id]);
      expect(await stuck()).toBe(before + 1);
    } finally {
      await owner.query('DELETE FROM pgboss.job WHERE id = $1', [id]);
      await worker.boss.deleteQueue(queue);
    }
  });
});

describe('no personal data or tokens in the worker log (acceptance 4)', () => {
  it('after every delivery above, the log holds neither addresses, names nor tokens', async () => {
    expect(worker.logs.length).toBeGreaterThan(0);
    const log = worker.logs.join('\n');
    for (const message of worker.transport.sent) {
      expect(log.includes(message.to), message.to).toBe(false);
      const token = /#token=([A-Za-z0-9_-]{43})/.exec(message.text)?.[1];
      if (token) expect(log.includes(token)).toBe(false);
    }
    expect(log).not.toMatch(/Nieuwe Collega|@test\.invalid|#token=/);
  });
});
