import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { platformAdmin } from '../external/external-setup';
import { errorOf } from '../support/auth-client';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { delivery, messagingEnv, reply, sentMessage, webhook } from './messaging-setup';

// Block B36 — security of the messaging webhook and the SMS usage report
// (DR-100): a missing, expired or wrong signature, or a changed body, is 401,
// logged and changes nothing; another provider is 404; without a provider or
// secret the webhook is 503; no phone number, SMS text or secret appears in
// the logs, the audit or an answer; the report is for platform_admin only.

let tdb: TestDatabase;
let app: INestApplication;
let off: INestApplication;
let owner: Client;
let r: Restaurant;
let restoreEnv: () => void;
const logs: string[] = [];
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const now = () => String(Math.floor(clock.now().getTime() / 1000));

const rejections = async () =>
  (
    await owner.query<{ reason: string }>(
      `SELECT after_json->>'reason' AS reason FROM platform_audit_event
       WHERE action = 'integration.messaging_webhook_rejected' ORDER BY occurred_at, id`,
    )
  ).rows.map((row) => row.reason);
const statusOf = async (id: string) =>
  (await owner.query<{ status: string }>('SELECT status FROM notification WHERE id = $1', [id])).rows[0]!.status;

beforeAll(async () => {
  tdb = await startTestDatabase();
  const restoreOff = messagingEnv(false);
  off = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  restoreOff();
  restoreEnv = messagingEnv();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, logs });
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  r = await restaurant(app, 'sms-sec');
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await off?.close();
  await app?.close();
  await tdb?.stop();
  restoreEnv?.();
});

describe('the signature', () => {
  it('missing, expired, wrong or over a changed body: 401, logged, nothing changes', async () => {
    const message = await sentMessage(owner, r);
    const event = delivery(clock, { messageId: message.messageId, segments: 1 });
    const answers = [
      await webhook(app, clock, event, { signature: null }),
      await webhook(app, clock, event, { timestamp: String(Number(now()) - 301) }),
      await webhook(app, clock, event, { timestamp: String(Number(now()) + 301) }),
      await webhook(app, clock, event, { secret: 'another-secret-of-at-least-32-characters!!' }),
      await webhook(app, clock, event, { tamper: (raw) => raw.replace('"segments":1', '"segments":9') }),
    ];
    for (const res of answers) {
      expect(res.status).toBe(401);
      expect(errorOf(res).code).toBe('MESSAGING_SIGNATURE_INVALID');
    }
    expect(await rejections()).toEqual(['missing', 'expired', 'expired', 'mismatch', 'mismatch']);
    expect(await statusOf(message.id)).toBe('sent');
    const { rows } = await owner.query('SELECT 1 FROM delivery_event');
    expect(rows).toEqual([]);
    // A valid signature within the tolerance is accepted.
    expect((await webhook(app, clock, event, { timestamp: String(Number(now()) - 299) })).status).toBe(200);
  });

  it('another provider is 404; a valid signature over an invalid event is 422', async () => {
    const event = reply(clock, '+31612345678', 'STOP');
    expect((await webhook(app, clock, event, { provider: 'twilio' })).status).toBe(404);
    const bad = await webhook(app, clock, { ...event, from: '0612345678' });
    expect(bad.status).toBe(422);
    expect(JSON.stringify(bad.body)).not.toContain('0612345678');
  });

  it('without a provider or webhook secret the webhook answers 503', async () => {
    const res = await webhook(off, clock, reply(clock, '+31612345678', 'STOP'));
    expect(res.status).toBe(503);
    expect(errorOf(res).code).toBe('MESSAGING_UNAVAILABLE');
  });
});

describe('personal data and secrets', () => {
  it('no phone number, SMS text or webhook secret appears in the logs, the audit or the answers', async () => {
    const phone = '+31687654321';
    // A guest with this number, so the STOP is applied and audited.
    await owner.query(`INSERT INTO guest (organisation_id, name, phone) VALUES ($1, 'Privé Persoon', $2)`, [
      r.scope.organisationId,
      phone,
    ]);
    const answer = await webhook(app, clock, reply(clock, phone, 'STOP'));
    expect(answer.status).toBe(200);
    expect(JSON.stringify(answer.body)).not.toContain(phone);
    const { rows: audit } = await owner.query(
      `SELECT after_json, reason FROM audit_event WHERE action LIKE 'guest.consent%'
       UNION ALL SELECT after_json, reason FROM platform_audit_event WHERE action LIKE 'integration.messaging%'`,
    );
    expect(audit.length).toBeGreaterThan(0);
    const { rows: stored } = await owner.query('SELECT * FROM delivery_event');
    const text = JSON.stringify(audit) + JSON.stringify(stored) + logs.join('\n');
    expect(text).not.toContain(phone);
    expect(text).not.toContain('687654321');
    expect(text).not.toContain('test-messaging-webhook-secret');
  });
});

describe('the SMS usage report', () => {
  it('is for platform_admin only: support is 403, an organisation admin 404 (a platform route), no session 401', async () => {
    const { browser: admin } = await platformAdmin(app, owner, clock);
    expect((await admin.send('get', '/admin/sms-usage')).status).toBe(200);
    const { browser: support } = await platformAdmin(app, owner, clock, 'support');
    expect((await support.send('get', '/admin/sms-usage')).status).toBe(403);
    expect((await r.admin.send('get', '/admin/sms-usage')).status).toBe(404);
    const { default: request } = await import('supertest');
    expect((await request(app.getHttpServer()).get('/admin/sms-usage')).status).toBe(401);
  });
});
