import type { INestApplication } from '@nestjs/common';
import { PosConnection } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { deliver, posEnv, posRestaurant, type PosRestaurant, walkIn } from './pos-setup';

// Block B35 — security of the POS walk-in import (DR-99 b; B35 acceptance 2):
// a missing, expired or wrong signature is refused and logged; inactive or
// unknown connections are 404; issuing a secret needs integration.manage and
// step-up; secrets never appear in answers after issuing, in the audit or in
// the logs; switched off, the routes answer 503.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let p: PosRestaurant;
let other: PosRestaurant;
let restoreEnv: () => void;
const logs: string[] = [];
const clock = new FakeClock(new Date('2026-09-24T17:32:00.000Z'));

const rejections = async (connectionId: string) =>
  (
    await owner.query<{ reason: string }>(
      `SELECT after_json->>'reason' AS reason FROM audit_event
       WHERE entity_id = $1 AND action = 'integration.pos_event_rejected' ORDER BY occurred_at`,
      [connectionId],
    )
  ).rows.map((row) => row.reason);
const events = async (connectionId: string) =>
  (
    await owner.query<{ n: number }>('SELECT count(*)::int AS n FROM pos_event WHERE connection_id = $1', [
      connectionId,
    ])
  ).rows[0]!.n;

beforeAll(async () => {
  restoreEnv = posEnv();
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, logs });
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  p = await posRestaurant(app, owner, 'pos-sec-a');
  other = await posRestaurant(app, owner, 'pos-sec-b');
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
  restoreEnv?.();
});

describe('the signature (acceptance 2)', () => {
  it('a wrong secret, a changed body or another connection’s secret is 401, logged, and records no event', async () => {
    const event = walkIn(clock);
    for (const res of [
      await deliver(app, clock, p.connection.id, 'gpos_not-the-secret', event),
      await deliver(app, clock, p.connection.id, p.secret, event, {
        tamper: (raw) => raw.replace('"partySize":2', '"partySize":8'),
      }),
      await deliver(app, clock, p.connection.id, other.secret, event),
    ]) {
      expect(res.status).toBe(401);
      expect(errorOf(res).code).toBe('POS_SIGNATURE_INVALID');
    }
    expect(await rejections(p.connection.id)).toEqual(['mismatch', 'mismatch', 'mismatch']);
    expect(await events(p.connection.id)).toBe(0);
  });

  it('a missing signature or timestamp, or one more than five minutes off, is 401', async () => {
    const before = (await rejections(p.connection.id)).length;
    const event = walkIn(clock);
    const old = String(Math.floor(clock.now().getTime() / 1000) - 301);
    const ahead = String(Math.floor(clock.now().getTime() / 1000) + 301);
    expect((await deliver(app, clock, p.connection.id, p.secret, event, { signature: null })).status).toBe(401);
    expect((await deliver(app, clock, p.connection.id, p.secret, event, { timestamp: 'yesterday' })).status).toBe(401);
    expect((await deliver(app, clock, p.connection.id, p.secret, event, { timestamp: old })).status).toBe(401);
    expect((await deliver(app, clock, p.connection.id, p.secret, event, { timestamp: ahead })).status).toBe(401);
    expect((await rejections(p.connection.id)).slice(before)).toEqual(['missing', 'missing', 'expired', 'expired']);
    // Within the window it is accepted.
    const recent = String(Math.floor(clock.now().getTime() / 1000) - 299);
    expect((await deliver(app, clock, p.connection.id, p.secret, event, { timestamp: recent })).status).toBe(200);
  });

  it('an unknown connection, a malformed id or a connection without a secret is 404, not 401', async () => {
    expect((await deliver(app, clock, '0192f0a0-0000-7000-8000-0000000000ff', p.secret, walkIn(clock))).status).toBe(
      404,
    );
    expect((await deliver(app, clock, 'not-a-uuid', p.secret, walkIn(clock))).status).toBe(404);
    const pending = await p.manager.send(
      'post',
      p.r.path('/pos-connections'),
      { provider: 'Tweede kassa' },
      {
        headers: idempotency(),
      },
    );
    const connection = PosConnection.parse(pending.body);
    expect(connection).toMatchObject({ status: 'pending', secretIssuedAt: null });
    expect((await deliver(app, clock, connection.id, p.secret, walkIn(clock))).status).toBe(404);
  });
});

describe('issuing a secret and reading the log', () => {
  it('needs step-up', async () => {
    const user = await createStaff(app);
    await grant(app, user.id, { organisationId: p.r.scope.organisationId }, 'organisation_admin');
    const browser = await signIn(app, user.email);
    const res = await browser.send(
      'post',
      p.r.path(`/pos-connections/${p.connection.id}/secret`),
      { version: p.connection.version },
      { headers: idempotency() },
    );
    expect(res.status).toBe(403);
    expect(errorOf(res).code).toBe('STEP_UP_REQUIRED');
  });

  it('Floor Staff (no integration.manage) may neither issue a secret nor read the log', async () => {
    const user = await createStaff(app);
    await grant(app, user.id, p.r.scope, 'floor_staff');
    const browser = await signIn(app, user.email, { stepUp: true });
    const issue = await browser.send(
      'post',
      p.r.path(`/pos-connections/${p.connection.id}/secret`),
      { version: p.connection.version },
      { headers: idempotency() },
    );
    expect(issue.status).toBe(403);
    expect((await browser.send('get', p.r.path('/pos-events'))).status).toBe(403);
  });

  it('an extra field in the body is refused (strict)', async () => {
    const res = await p.manager.send(
      'post',
      p.r.path(`/pos-connections/${p.connection.id}/secret`),
      { version: p.connection.version, secret: 'mine' },
      { headers: idempotency() },
    );
    expect(res.status).toBe(422);
  });

  it('no secret appears in the logs or the audit', async () => {
    const audit = await owner.query(
      "SELECT before_json, after_json FROM audit_event WHERE action LIKE 'integration.pos%'",
    );
    const text = JSON.stringify(audit.rows) + logs.join('\n');
    for (const secret of [p.secret, other.secret]) expect(text).not.toContain(secret);
    expect(text).not.toMatch(/gpos_[A-Za-z0-9_-]{20,}/);
  });
});

describe('switched off (DR-99 a)', () => {
  it('the intake and issuing answer 503; connection records still work', async () => {
    const restore = posEnv(false);
    const off = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
    try {
      const intake = await deliver(off, clock, p.connection.id, p.secret, walkIn(clock));
      expect(intake.status).toBe(503);
      expect(errorOf(intake).code).toBe('POS_WALKINS_UNAVAILABLE');
      const user = await createStaff(off);
      await grant(off, user.id, { organisationId: p.r.scope.organisationId }, 'organisation_admin');
      const browser = await signIn(off, user.email, { stepUp: true });
      const issue = await browser.send(
        'post',
        p.r.path(`/pos-connections/${p.connection.id}/secret`),
        { version: p.connection.version },
        { headers: idempotency() },
      );
      expect(issue.status).toBe(503);
      expect((await browser.send('get', p.r.path('/pos-connections'))).status).toBe(200);
    } finally {
      await off.close();
      restore();
    }
  });
});
