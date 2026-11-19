import type { INestApplication } from '@nestjs/common';
import { IssuedPosSecret, PosConnection, POS_SIGNATURE_HEADER, POS_TIMESTAMP_HEADER } from '@guestit/contracts';
import type { Client } from 'pg';
import request from 'supertest';
import { expect } from 'vitest';
import { posSignature } from '../../src/modules/integrations/pos/pos-walkins.config';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { createStaff } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import type { FakeClock } from '../support/test-app';

// Block B35 — shared set-up of the POS walk-in suites (DR-99).

export const TEST_ENCRYPTION_KEY = 'test-encryption-key-of-at-least-32-characters';

/** Switch the import on with the simulated POS for the api under test (DR-99 a). */
export function posEnv(on = true): () => void {
  const keys = ['POS_WALKINS', 'POS_WALKINS_PROVIDER', 'ENCRYPTION_KEY'] as const;
  const before = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  if (on) {
    process.env.POS_WALKINS = 'on';
    process.env.POS_WALKINS_PROVIDER = 'simulated';
    process.env.ENCRYPTION_KEY = TEST_ENCRYPTION_KEY;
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

export async function setWalkIns(owner: Client, scope: { organisationId: string; locationId: string }, on: boolean) {
  await owner.query(
    `INSERT INTO location_reservation_settings (organisation_id, location_id, walkins_enabled) VALUES ($1, $2, $3)
     ON CONFLICT (location_id) DO UPDATE SET walkins_enabled = EXCLUDED.walkins_enabled`,
    [scope.organisationId, scope.locationId, on],
  );
}

export interface PosRestaurant {
  r: Restaurant;
  /** An organisation admin with step-up (integration.manage). */
  manager: Awaited<ReturnType<typeof signIn>>;
  connection: PosConnection;
  secret: string;
}

/** A restaurant with walk-ins on, a POS connection and its secret. */
export async function posRestaurant(app: INestApplication, owner: Client, key: string): Promise<PosRestaurant> {
  const r = await restaurant(app, key);
  await setWalkIns(owner, r.scope, true);
  const user = await createStaff(app);
  await grant(app, user.id, { organisationId: r.scope.organisationId }, 'organisation_admin');
  const manager = await signIn(app, user.email, { stepUp: true });
  const created = await manager.send(
    'post',
    r.path('/pos-connections'),
    { provider: 'Kassa Test' },
    {
      headers: idempotency(),
    },
  );
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const pending = PosConnection.parse(created.body);
  const issued = await issueSecret(manager, r, pending);
  return { r, manager, connection: issued.connection, secret: issued.secret };
}

export async function issueSecret(
  manager: PosRestaurant['manager'],
  r: Restaurant,
  connection: PosConnection,
): Promise<IssuedPosSecret> {
  const res = await manager.send(
    'post',
    r.path(`/pos-connections/${connection.id}/secret`),
    { version: connection.version },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return IssuedPosSecret.parse(res.body);
}

export interface DeliverOptions {
  secret?: string;
  /** Unix seconds; default the test clock. */
  timestamp?: string;
  signature?: string | null;
  /** Change the body after signing (tampering). */
  tamper?: (raw: string) => string;
}

/** Posts one event as the POS would: the raw JSON, signed with the connection's secret. */
export function deliver(
  app: INestApplication,
  clock: FakeClock,
  connectionId: string,
  secret: string,
  event: unknown,
  options: DeliverOptions = {},
) {
  const raw = JSON.stringify(event);
  const timestamp = options.timestamp ?? String(Math.floor(clock.now().getTime() / 1000));
  const signature =
    options.signature === null
      ? undefined
      : (options.signature ?? posSignature(options.secret ?? secret, timestamp, raw));
  let req = request(app.getHttpServer())
    .post(`/integrations/pos/${connectionId}/events`)
    .set('Content-Type', 'application/json')
    .set(POS_TIMESTAMP_HEADER, timestamp);
  if (signature) req = req.set(POS_SIGNATURE_HEADER, signature);
  return req.send(options.tamper ? options.tamper(raw) : raw);
}

let counter = 0;

/** A walk-in event `minutesAgo` before the test clock. */
export function walkIn(clock: FakeClock, fields: Record<string, unknown> = {}, minutesAgo = 5) {
  counter += 1;
  return {
    eventId: `E-${Date.now().toString(36)}-${counter}`,
    type: 'walk_in',
    occurredAt: new Date(clock.now().getTime() - minutesAgo * 60_000).toISOString(),
    partySize: 2,
    ...fields,
  };
}
