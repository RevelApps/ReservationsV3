import type { INestApplication } from '@nestjs/common';
import { MessagingWebhookResult } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { delivery, messagingEnv, reply, sentMessage, webhook } from './messaging-setup';

// Block B36 — concurrency of the messaging webhook (DR-100): one event
// delivered several times at once is applied once (one status change, one
// ledger entry); two different reports of one message never count its
// segments twice; parallel STOP replies record one consent event.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
let restoreEnv: () => void;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));

const parallel = async (events: unknown[]) =>
  (await Promise.all(events.map((event) => webhook(app, clock, event)))).map((res) => {
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return MessagingWebhookResult.parse(res.body).outcome;
  });

beforeAll(async () => {
  restoreEnv = messagingEnv();
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, maxConnections: 12 });
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  r = await restaurant(app, 'sms-conc');
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
  restoreEnv?.();
});

describe('parallel deliveries', () => {
  it('five deliveries of one report at once: applied once, four duplicates, one ledger entry', async () => {
    const message = await sentMessage(owner, r);
    const event = delivery(clock, { messageId: message.messageId, segments: 3 });
    const outcomes = await parallel(Array.from({ length: 5 }, () => event));
    expect(outcomes.sort()).toEqual(['applied', 'duplicate', 'duplicate', 'duplicate', 'duplicate']);
    const { rows } = await owner.query('SELECT messages, segments FROM sms_usage_ledger WHERE location_id = $1', [
      r.scope.locationId,
    ]);
    expect(rows).toEqual([{ messages: 1, segments: 3 }]);
  });

  it('five different reports of one message at once count its segments once', async () => {
    const message = await sentMessage(owner, r);
    const before = await owner.query<{ messages: number; segments: number }>(
      'SELECT messages, segments FROM sms_usage_ledger WHERE location_id = $1',
      [r.scope.locationId],
    );
    const events = Array.from({ length: 5 }, (_, i) =>
      delivery(clock, { messageId: message.messageId, segments: 2 }, i),
    );
    await parallel(events);
    const { rows } = await owner.query<{ messages: number; segments: number }>(
      'SELECT messages, segments FROM sms_usage_ledger WHERE location_id = $1',
      [r.scope.locationId],
    );
    expect(rows[0]!.messages - before.rows[0]!.messages).toBe(1);
    expect(rows[0]!.segments - before.rows[0]!.segments).toBe(2);
    const { rows: n } = await owner.query<{ segments: number; status: string }>(
      'SELECT segments, status FROM notification WHERE id = $1',
      [message.id],
    );
    expect(n[0]).toEqual({ segments: 2, status: 'delivered' });
  });

  it('five STOP replies at once record one consent event', async () => {
    const phone = '+31633334444';
    await owner.query("INSERT INTO guest (organisation_id, name, phone) VALUES ($1, 'Snel Stop', $2)", [
      r.scope.organisationId,
      phone,
    ]);
    const outcomes = await parallel(Array.from({ length: 5 }, () => reply(clock, phone, 'STOP')));
    expect(outcomes.filter((o) => o === 'applied')).toHaveLength(1);
    const { rows } = await owner.query(
      "SELECT count(*)::int AS n FROM consent_event c JOIN guest g ON g.id = c.guest_id WHERE g.phone = $1 AND c.kind = 'sms'",
      [phone],
    );
    expect(rows).toEqual([{ n: 1 }]);
  });
});
