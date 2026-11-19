import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import {
  ErrorEnvelope,
  MessagingWebhookEvent,
  MessagingWebhookResult,
  NotificationLog,
  SmsUsageReport,
} from '@guestit/contracts';
import { Client } from 'pg';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { restaurant } from '../capacity/capacity-setup';
import { platformAdmin } from '../external/external-setup';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { delivery, messagingEnv, reply, sentMessage, webhook } from './messaging-setup';

// Block B36 — the messaging routes answer as the generated OpenAPI document
// says: every status is declared and every body parses with its contract
// schema (re-pointed at the real providers' sandboxes once DR-06 chooses them).

type Operation = { responses: Record<string, unknown> };
const doc = JSON.parse(readFileSync(require.resolve('@guestit/contracts/openapi.json'), 'utf8')) as {
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, { properties?: Record<string, unknown>; required?: string[] }> };
};

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let restore: () => void;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const WEBHOOK = '/integrations/messaging/{provider}/webhook';

function check(res: request.Response, method: string, path: string, schema: z.ZodType): void {
  const declared = doc.paths[path]?.[method]?.responses ?? {};
  expect(Object.keys(declared), `${method.toUpperCase()} ${path} declares ${res.status}`).toContain(String(res.status));
  const parsed = res.status >= 300 ? ErrorEnvelope.safeParse(res.body) : schema.safeParse(res.body);
  expect(parsed.success, JSON.stringify(res.body)).toBe(true);
}

beforeAll(async () => {
  restore = messagingEnv();
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  restore();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('the messaging routes match the contract', () => {
  it('the document declares the schemas, the signed webhook without session and the new log field', () => {
    for (const name of ['MessagingWebhookResult', 'SmsUsageReport', 'MessagingWebhookEventBody']) {
      expect(doc.components.schemas[name], name).toBeDefined();
    }
    expect(doc.components.schemas.NotificationLogEntry?.required).toContain('deliveredAt');
    expect((doc.paths[WEBHOOK]?.post as { security?: unknown[] }).security).toEqual([]);
    // The documented body is what the server's model accepts.
    expect(MessagingWebhookEvent.safeParse(reply(clock, '+31612345678', 'STOP')).success).toBe(true);
    expect(MessagingWebhookEvent.safeParse(delivery(clock, { messageId: 'm', segments: 1 })).success).toBe(true);
  });

  it('every answer of the webhook, the report and the log is declared and parses', async () => {
    const r = await restaurant(app, 'sms-contract');
    const message = await sentMessage(owner, r);
    const event = delivery(clock, { messageId: message.messageId, segments: 1 });
    for (const res of [
      await webhook(app, clock, event),
      await webhook(app, clock, event),
      await webhook(app, clock, delivery(clock, { messageId: 'unknown' })),
      await webhook(app, clock, reply(clock, '+31612345678', 'hallo')),
      await webhook(app, clock, event, { signature: null }),
      await webhook(app, clock, event, { provider: 'other' }),
      await webhook(app, clock, { type: 'delivery' }),
    ]) {
      check(res, 'post', WEBHOOK, MessagingWebhookResult);
    }
    const { browser } = await platformAdmin(app, owner, clock);
    for (const res of [
      await browser.send('get', '/admin/sms-usage?month=2026-09'),
      await browser.send('get', '/admin/sms-usage?month=bad'),
    ]) {
      check(res, 'get', '/admin/sms-usage', SmsUsageReport);
    }
    const log = await r.admin.send('get', r.path(`/notifications?reservationId=${message.reservationId}`));
    check(log, 'get', '/orgs/{orgId}/locations/{locationId}/notifications', NotificationLog);
    expect(NotificationLog.parse(log.body).items.find((n) => n.id === message.id)).toMatchObject({
      status: 'delivered',
    });
  });
});
