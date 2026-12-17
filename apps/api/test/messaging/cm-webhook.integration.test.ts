import type { INestApplication } from '@nestjs/common';
import { CmWebhookResponse } from '@guestit/contracts';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { sentMessage } from './messaging-setup';

// FEAT-026 P3 part B (DR-177): CM.com's status reports and replies against the
// real api and database, with fake payloads in CM.com's documented shapes
// (CM.com is never called):
//   - the route exists only with MESSAGING_PROVIDER=cm and CM_WEBHOOK_TOKEN;
//     a wrong token or an address outside the allowlist is 404 and audited
//     without the token;
//   - a status report matched by our reference updates the message once;
//     a repeat is a duplicate; an unknown reference is ignored with 200;
//   - STOP to the shared number withdraws SMS consent (the B36 path);
//   - the request log never shows the token.

const TOKEN = 'cm-test-token-0123456789abcdefghijklmnop';
const SENDER = '+3197010203040';
const PHONE = '+31612345678';
const ENV = {
  MESSAGING_PROVIDER: 'cm',
  SMS_PROVIDER_API_KEY: '00000000-0000-0000-0000-000000000000',
  SMS_SENDER_ID: SENDER,
  CM_WEBHOOK_TOKEN: TOKEN,
  CM_WEBHOOK_ALLOWED_IPS: '',
} as const;

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
let before: Record<string, string | undefined> = {};
const clock = new FakeClock(new Date('2027-05-12T10:00:00.000Z'));

const post = (path: string, body: unknown) =>
  request(app.getHttpServer()).post(path).set('Content-Type', 'application/json').send(JSON.stringify(body));
const statusReport = (reference: string, code: number) => ({
  messages: {
    msg: {
      received: '2027-05-12T11:59:00',
      to: '0031612345678',
      reference,
      status: { code, errorCode: code === 3 ? 12 : null, errorDescription: code === 3 ? 'Handset error' : null },
      operator: '20408',
    },
  },
});

beforeAll(async () => {
  before = Object.fromEntries(Object.keys(ENV).map((key) => [key, process.env[key]]));
  Object.assign(process.env, ENV);
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  r = await restaurant(app, 'cm-hook');
}, 180_000);

afterAll(async () => {
  for (const [key, value] of Object.entries(before)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

/** An SMS Guestit sent through CM.com: CM.com knows it by our reference, the notification id. */
async function cmMessage() {
  const message = await sentMessage(owner, r, 'sms');
  await owner.query(`UPDATE notification SET provider = 'cm', provider_message_id = id::text WHERE id = $1`, [
    message.id,
  ]);
  return message.id;
}

describe('CM.com callbacks (FEAT-026 P3 part B)', () => {
  it('a wrong token is 404, like any unknown path, and the refusal is audited without the token', async () => {
    const res = await post('/integrations/cm/not-the-token/status', statusReport('x', 2));
    expect(res.status).toBe(404);
    const audit = await owner.query<{ after_json: unknown }>(
      // A refused webhook has no tenant: it is a platform audit event, like the signed webhook's refusal.
      `SELECT after_json FROM platform_audit_event WHERE action = 'integration.messaging_webhook_rejected'
       ORDER BY occurred_at DESC LIMIT 1`,
    );
    expect(audit.rows[0]?.after_json).toEqual({ provider: 'cm', reason: 'token' });
    expect(JSON.stringify(audit.rows)).not.toContain('not-the-token');
  });

  it('delivered (2): the message is delivered once; the same report again is a duplicate', async () => {
    const id = await cmMessage();
    const first = await post(`/integrations/cm/${TOKEN}/status`, statusReport(id, 2));
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(CmWebhookResponse.parse(first.body).results).toEqual([
      { eventId: `cm:${id}:2`, outcome: 'applied', reason: null },
    ]);
    const row = await owner.query<{ status: string; delivered_at: Date }>(
      'SELECT status, delivered_at FROM notification WHERE id = $1',
      [id],
    );
    expect(row.rows[0]!.status).toBe('delivered');
    // 11:59 CEST is 09:59 UTC.
    expect(row.rows[0]!.delivered_at.toISOString()).toBe('2027-05-12T09:59:00.000Z');
    const again = await post(`/integrations/cm/${TOKEN}/status`, statusReport(id, 2));
    expect(CmWebhookResponse.parse(again.body).results[0]!.outcome).toBe('duplicate');
  });

  it('failed (3): undelivered with a short error class, never CM.com’s text', async () => {
    const id = await cmMessage();
    await post(`/integrations/cm/${TOKEN}/status`, statusReport(id, 3));
    const row = await owner.query<{ status: string; error_code: string }>(
      'SELECT status, error_code FROM notification WHERE id = $1',
      [id],
    );
    expect(row.rows[0]).toEqual({ status: 'undelivered', error_code: 'cm_12' });
  });

  it('an unknown reference and an accepted (0) report answer 200 and change nothing', async () => {
    const unknown = await post(`/integrations/cm/${TOKEN}/status`, statusReport('no-such-reference', 2));
    expect(unknown.status).toBe(200);
    expect(CmWebhookResponse.parse(unknown.body).results[0]).toMatchObject({
      outcome: 'ignored',
      reason: 'unknown_message',
    });
    const accepted = await post(`/integrations/cm/${TOKEN}/status`, statusReport('anything', 0));
    expect(CmWebhookResponse.parse(accepted.body).results).toEqual([]);
  });

  it('STOP to the shared number withdraws SMS consent; a reply to another number does nothing', async () => {
    const guest = await owner.query<{ id: string }>(
      `INSERT INTO guest (organisation_id, name, phone) VALUES ($1, 'Anna Test', $2) RETURNING id`,
      [r.scope.organisationId, PHONE],
    );
    const inbound = (to: string) => ({
      from: { number: '0031612345678', name: null },
      to: { number: to },
      message: { text: 'STOP', media: null, custom: null },
      reference: null,
      groupings: null,
      timeUtc: '2027-05-12T09:58:00',
      channel: 'SMS',
    });
    const other = await post(`/integrations/cm/${TOKEN}/inbound`, inbound('+3197099999999'));
    expect(CmWebhookResponse.parse(other.body).results).toEqual([]);
    const res = await post(`/integrations/cm/${TOKEN}/inbound`, inbound('003197010203040'));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(CmWebhookResponse.parse(res.body).results[0]!.outcome).toBe('applied');
    const consent = await owner.query<{ granted: boolean; source: string }>(
      `SELECT granted, source FROM consent_event WHERE guest_id = $1 AND kind = 'sms'`,
      [guest.rows[0]!.id],
    );
    expect(consent.rows).toEqual([{ granted: false, source: 'guest' }]);
    // CM.com's retry of the same reply is a duplicate.
    const retry = await post(`/integrations/cm/${TOKEN}/inbound`, inbound('003197010203040'));
    expect(CmWebhookResponse.parse(retry.body).results[0]!.outcome).toBe('duplicate');
  });

  it('a body that is not CM.com’s shape is 422', async () => {
    const res = await post(`/integrations/cm/${TOKEN}/status`, { type: 'delivery' });
    expect(res.status).toBe(422);
  });
});
