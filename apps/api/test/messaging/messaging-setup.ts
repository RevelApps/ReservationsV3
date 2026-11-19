import type { INestApplication } from '@nestjs/common';
import { MESSAGING_SIGNATURE_HEADER, MESSAGING_TIMESTAMP_HEADER, ReservationResult } from '@guestit/contracts';
import type { Client } from 'pg';
import request from 'supertest';
import { expect } from 'vitest';
import { messagingSignature } from '../../src/modules/notifications/messaging/messaging.config';
import type { Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
import type { FakeClock } from '../support/test-app';

// Block B36 — shared set-up of the messaging suites (DR-100).

export const TEST_WEBHOOK_SECRET = 'test-messaging-webhook-secret-32-characters!';

/** The simulated provider and its webhook secret for the api under test (DR-100 a). */
export function messagingEnv(on = true): () => void {
  const keys = ['MESSAGING_PROVIDER', 'MESSAGING_WEBHOOK_SECRET'] as const;
  const before = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  if (on) {
    process.env.MESSAGING_PROVIDER = 'simulated';
    process.env.MESSAGING_WEBHOOK_SECRET = TEST_WEBHOOK_SECRET;
  } else {
    for (const key of keys) delete process.env[key];
  }
  return () => {
    for (const key of keys) {
      const value = before[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

export async function setSms(owner: Client, locationId: string, on: boolean) {
  await owner.query('UPDATE location SET sms_enabled = $2 WHERE id = $1', [locationId, on]);
}

export interface WebhookOptions {
  secret?: string;
  timestamp?: string;
  signature?: string | null;
  provider?: string;
  tamper?: (raw: string) => string;
}

/** Posts one event as the provider would: the raw JSON, signed with the webhook secret. */
export function webhook(app: INestApplication, clock: FakeClock, event: unknown, options: WebhookOptions = {}) {
  const raw = JSON.stringify(event);
  const timestamp = options.timestamp ?? String(Math.floor(clock.now().getTime() / 1000));
  const signature =
    options.signature === null
      ? undefined
      : (options.signature ?? messagingSignature(options.secret ?? TEST_WEBHOOK_SECRET, timestamp, raw));
  let req = request(app.getHttpServer())
    .post(`/integrations/messaging/${options.provider ?? 'simulated'}/webhook`)
    .set('Content-Type', 'application/json')
    .set(MESSAGING_TIMESTAMP_HEADER, timestamp);
  if (signature) req = req.set(MESSAGING_SIGNATURE_HEADER, signature);
  return req.send(options.tamper ? options.tamper(raw) : raw);
}

let counter = 0;
const nextId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(counter += 1)}`;

/** A delivery report for a message, `minutesAgo` before the test clock. */
export function delivery(
  clock: FakeClock,
  fields: { messageId: string; channel?: 'email' | 'sms'; status?: 'delivered' | 'failed' } & Record<string, unknown>,
  minutesAgo = 1,
) {
  return {
    id: nextId('D'),
    type: 'delivery',
    channel: 'sms',
    status: 'delivered',
    occurredAt: new Date(clock.now().getTime() - minutesAgo * 60_000).toISOString(),
    ...fields,
  };
}

/** An SMS a guest sends back. */
export function reply(clock: FakeClock, from: string, text: string) {
  return { id: nextId('I'), type: 'inbound', channel: 'sms', from, text, occurredAt: clock.now().toISOString() };
}

/**
 * A message the worker sent (status `sent`) for a new reservation, written
 * directly for the suites without a worker: a `request_confirmed` message,
 * which a counter booking never plans itself.
 */
export async function sentMessage(
  owner: Client,
  r: Restaurant,
  channel: 'email' | 'sms' = 'sms',
): Promise<{ id: string; messageId: string; reservationId: string }> {
  counter += 1;
  const day = 1 + (counter % 28);
  const booked = await r.admin.send(
    'post',
    r.path('/reservations'),
    {
      date: `2026-11-${String(day).padStart(2, '0')}`,
      time: `${17 + (Math.floor(counter / 28) % 4)}:00`,
      partySize: 2,
      channel: 'counter',
      seat: { type: 'zone', id: r.kamer.id },
      guest: { name: `Bericht ${counter}` },
    },
    { headers: idempotency() },
  );
  expect(booked.status, JSON.stringify(booked.body)).toBe(201);
  const reservationId = ReservationResult.parse(booked.body).reservation.id;
  const messageId = nextId(channel === 'sms' ? 'sim-sms' : '<mail');
  const { rows } = await owner.query<{ id: string }>(
    `INSERT INTO notification (organisation_id, location_id, reservation_id, channel, template, language, due_at,
                               status, sent_at, attempts, provider, provider_message_id)
     VALUES ($1, $2, $3, $4, 'request_confirmed', 'nl', now(), 'sent', now(), 1, $5, $6) RETURNING id`,
    [
      r.scope.organisationId,
      r.scope.locationId,
      reservationId,
      channel,
      channel === 'sms' ? 'simulated' : 'smtp',
      messageId,
    ],
  );
  return { id: rows[0]!.id, messageId, reservationId };
}
