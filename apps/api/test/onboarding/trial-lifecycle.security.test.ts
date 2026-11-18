import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp, TestCaptcha } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { download, unzip } from '../support/zip-reader';

// Block B28b security (DR-83 a, c): the read-only lock is decided by the
// server for every staff change after authorization (out of scope stays 404,
// without the permission 403); the organisation export needs an
// organisation-wide guest.export with a recent password, holds no secrets,
// defuses spreadsheet formulas and is audited without personal data.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-20T10:00:00.000Z'));

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, captcha: new TestCaptcha() });
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  r = await restaurant(app, 'trial-sec');
  // A guest whose name is a spreadsheet formula, booked online.
  const booked = await request(app.getHttpServer())
    .post('/public/book/pub-trial-sec/reservations')
    .set('X-Forwarded-For', '198.51.100.7')
    .set(idempotency())
    .send({
      date: '2026-09-25',
      time: '19:00',
      partySize: 2,
      language: 'nl',
      guest: { name: '=HYPERLINK("https://evil.invalid")', email: 'formula@test.invalid', phone: '+31 6 1234 5678' },
    });
  expect(booked.status).toBe(201);
}, 180_000);

afterAll(async () => {
  delete process.env.TRUST_PROXY;
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

const emailOf = async (userId: string) =>
  (await owner.query<{ email: string }>('SELECT email FROM user_ WHERE id = $1', [userId])).rows[0]!.email;

describe('the organisation export (DR-83 c)', () => {
  it('needs an organisation-wide guest.export and a step-up; a location grant is 403', async () => {
    const path = `/orgs/${r.scope.organisationId}/export`;
    expect(errorOf(await r.admin.send('get', path)).code).toBe('STEP_UP_REQUIRED');
    const manager = await createStaff(app);
    await grant(app, manager.id, r.scope, 'location_manager');
    const local = await signIn(app, manager.email, { stepUp: true });
    expect((await local.send('get', path)).status).toBe(403);
    const anonymous = await request(app.getHttpServer()).get(path);
    expect(anonymous.status).toBe(401);
  });

  it('holds the organisation’s data without hashes or tokens, with formulas defused, and is audited with counts only', async () => {
    const admin = await signIn(app, await emailOf(r.adminId), { stepUp: true });
    const res = await download(app, admin, `/orgs/${r.scope.organisationId}/export`);
    expect(res.status).toBe(200);
    const files = unzip(res.body as Buffer);
    for (const name of ['location.csv', 'zone.csv', 'floor_table.csv', 'service.csv', 'guest.csv', 'reservation.csv']) {
      expect(files.has(name), name).toBe(true);
    }
    const header = (name: string) => files.get(name)!.split('\r\n')[0]!.split(',');
    for (const [name] of files) {
      for (const column of header(name)) expect(column, `${name}:${column}`).not.toMatch(/hash|token|secret|password/);
    }
    expect(header('reservation.csv')).toContain('guest_name');
    expect(files.get('reservation.csv')).toContain(`"'=HYPERLINK(""https://evil.invalid"")"`);
    expect(files.get('guest.csv')).toContain('formula@test.invalid');
    expect(files.get('floor_table.csv')!.split('\r\n').filter(Boolean)).toHaveLength(5); // header + K1, K2, S1, S2

    const audit = (
      await owner.query<{ actor_id: string; after_json: Record<string, unknown> }>(
        `SELECT actor_id, after_json FROM audit_event WHERE organisation_id = $1 AND action = 'organisation.exported'`,
        [r.scope.organisationId],
      )
    ).rows;
    expect(audit).toHaveLength(1);
    expect(audit[0]!.actor_id).toBe(r.adminId);
    expect(JSON.stringify(audit[0]!.after_json)).not.toContain('formula@test.invalid');
  });
});

describe('the read-only lock (DR-83 a)', () => {
  it('is decided after scope and permission, for every change, and lifted by nothing in the browser', async () => {
    await owner.query(
      `UPDATE trial_state SET state = 'read_only', verified_at = $2, trial_ends_at = $3, grace_ends_at = $4,
         deletion_due_at = $5 WHERE organisation_id = $1`,
      [
        r.scope.organisationId,
        new Date('2026-08-01T00:00:00Z'),
        new Date('2026-08-31T00:00:00Z'),
        new Date('2026-09-07T00:00:00Z'),
        new Date('2026-12-06T00:00:00Z'),
      ],
    );
    const admin = await signIn(app, await emailOf(r.adminId), { stepUp: true });
    const changes: Array<['post' | 'put' | 'patch' | 'delete', string, object | undefined]> = [
      ['post', r.path('/zones'), { name: 'X', sortOrder: 1 }],
      ['put', r.path(`/zones/${r.kamer.id}`), { name: 'Y', sortOrder: 1, version: 1 }],
      ['delete', r.path(`/tables/${r.k1.id}`), undefined],
      ['post', `/orgs/${r.scope.organisationId}/guests`, { name: 'Nieuw', email: 'n@test.invalid' }],
      ['put', `/orgs/${r.scope.organisationId}/settings`, {}],
      ['post', `/orgs/${r.scope.organisationId}/users/invite`, { email: 'i@test.invalid', role: 'staff' }],
    ];
    for (const [method, path, body] of changes) {
      const res = await admin.send(method, path, body, { headers: idempotency() });
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(errorOf(res).code, `${method} ${path}`).toBe('TRIAL_READ_ONLY');
    }
    // A header or a missing key changes nothing: without an Idempotency-Key the lock still answers first.
    expect(errorOf(await admin.send('post', r.path('/zones'), { name: 'Z', sortOrder: 1 })).code).toBe(
      'TRIAL_READ_ONLY',
    );
    // An outsider still gets 404 and learns nothing about the trial.
    const neighbour = await restaurant(app, 'trial-sec-other');
    const res = await neighbour.admin.send(
      'post',
      r.path('/zones'),
      { name: 'X', sortOrder: 1 },
      { headers: idempotency() },
    );
    expect(res.status).toBe(404);
    // Exports stay open.
    const exported = await download(app, admin, `/orgs/${r.scope.organisationId}/export`);
    expect(exported.status).toBe(200);
    // Nothing changed.
    const zones = await owner.query('SELECT count(*)::int AS n FROM zone WHERE organisation_id = $1', [
      r.scope.organisationId,
    ]);
    expect(zones.rows[0].n).toBe(2);
  });
});
