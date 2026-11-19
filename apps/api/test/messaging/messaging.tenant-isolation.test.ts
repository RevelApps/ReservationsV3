import type { INestApplication } from '@nestjs/common';
import { MessagingWebhookResult } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { delivery, messagingEnv, reply, sentMessage, webhook } from './messaging-setup';

// Block B36 — tenant isolation of the messaging webhook (DR-100): the message
// decides the tenant, so a report changes only that message and its own
// location's ledger; a STOP is recorded per organisation in that
// organisation's scope; row-level security keeps delivery events and the
// ledger to their tenant, and the application cannot delete them.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let a: Restaurant;
let b: Restaurant;
let restoreEnv: () => void;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));

const post = async (event: unknown) => MessagingWebhookResult.parse((await webhook(app, clock, event)).body);

beforeAll(async () => {
  restoreEnv = messagingEnv();
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  a = await restaurant(app, 'sms-ten-a');
  b = await restaurant(app, 'sms-ten-b');
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
  restoreEnv?.();
});

describe('the message decides the tenant', () => {
  it('a report for B’s message changes B’s message and B’s ledger only', async () => {
    const inA = await sentMessage(owner, a);
    const inB = await sentMessage(owner, b);
    expect((await post(delivery(clock, { messageId: inB.messageId, segments: 2 }))).outcome).toBe('applied');
    const { rows } = await owner.query<{ id: string; status: string }>(
      'SELECT id, status FROM notification WHERE id = ANY($1) ORDER BY status',
      [[inA.id, inB.id]],
    );
    expect(rows).toEqual([
      { id: inB.id, status: 'delivered' },
      { id: inA.id, status: 'sent' },
    ]);
    const { rows: ledger } = await owner.query('SELECT organisation_id, location_id, segments FROM sms_usage_ledger');
    expect(ledger).toEqual([{ organisation_id: b.scope.organisationId, location_id: b.scope.locationId, segments: 2 }]);
    const { rows: events } = await owner.query('SELECT organisation_id, location_id FROM delivery_event');
    expect(events).toEqual([{ organisation_id: b.scope.organisationId, location_id: b.scope.locationId }]);
  });

  it('a STOP from a number known in both organisations is recorded in each organisation’s own scope', async () => {
    const phone = '+31611112222';
    for (const r of [a, b]) {
      await owner.query("INSERT INTO guest (organisation_id, name, phone) VALUES ($1, 'Twee Zaken', $2)", [
        r.scope.organisationId,
        phone,
      ]);
    }
    const stop = reply(clock, phone, 'STOP');
    expect((await post(stop)).outcome).toBe('applied');
    const { rows } = await owner.query(
      `SELECT c.organisation_id, g.organisation_id AS guest_organisation FROM consent_event c
         JOIN guest g ON g.id = c.guest_id WHERE g.phone = $1 ORDER BY c.organisation_id`,
      [phone],
    );
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row.organisation_id).toBe(row.guest_organisation);
    const { rows: events } = await owner.query(
      'SELECT organisation_id, location_id FROM delivery_event WHERE provider_event_id = $1 ORDER BY organisation_id',
      [stop.id],
    );
    expect(events.map((e) => e.organisation_id).sort()).toEqual(
      [a.scope.organisationId, b.scope.organisationId].sort(),
    );
    expect(events.every((e) => e.location_id === null)).toBe(true);
  });
});

describe('row-level security', () => {
  it('the application login sees only its tenant’s delivery events and ledger, and cannot write into another', async () => {
    const client = new Client({ connectionString: tdb.appUrl });
    await client.connect();
    try {
      await client.query('BEGIN');
      expect((await client.query('SELECT 1 FROM delivery_event')).rows).toEqual([]);
      expect((await client.query('SELECT 1 FROM sms_usage_ledger')).rows).toEqual([]);
      await client.query(`SELECT set_config('app.organisation_id', $1, true)`, [a.scope.organisationId]);
      const seen = await client.query('SELECT DISTINCT organisation_id FROM delivery_event');
      expect(seen.rows).toEqual([{ organisation_id: a.scope.organisationId }]);
      expect((await client.query('SELECT 1 FROM sms_usage_ledger')).rows).toEqual([]);
      await expect(
        client.query(
          `INSERT INTO sms_usage_ledger (organisation_id, location_id, month, messages, segments)
           VALUES ($1, $2, '2026-09-01', 1, 1)`,
          [b.scope.organisationId, b.scope.locationId],
        ),
      ).rejects.toThrow(/row-level security/);
    } finally {
      await client.query('ROLLBACK');
      await client.end();
    }
  });

  it('the application cannot delete or change delivery events, nor delete ledger rows', async () => {
    for (const statement of [
      'DELETE FROM delivery_event',
      "UPDATE delivery_event SET outcome = 'ignored'",
      'DELETE FROM sms_usage_ledger',
    ]) {
      const client = new Client({ connectionString: tdb.appUrl });
      await client.connect();
      try {
        await client.query('BEGIN');
        await client.query(`SELECT set_config('app.organisation_id', $1, true)`, [b.scope.organisationId]);
        await expect(client.query(statement), statement).rejects.toThrow(/permission denied/);
      } finally {
        await client.query('ROLLBACK');
        await client.end();
      }
    }
  });
});
