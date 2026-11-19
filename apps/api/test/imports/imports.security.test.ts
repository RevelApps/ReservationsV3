import type { INestApplication } from '@nestjs/common';
import { ImportJob } from '@guestit/contracts';
import { memoryObjectStore } from '@guestit/backend';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { fixture, uploaded, uploadFile } from './imports-setup';

// Block B23: the server decides who imports (AUTHORIZATION-MATRIX.md:
// import.execute — Organisation Admin and Location Manager; not Host, Floor
// Staff or Read Only). Every write needs an Idempotency-Key and the CSRF
// token; without a session: 401 and the body is never read; without object
// storage: 503 (import off), never a 500.

let tdb: TestDatabase;
let app: INestApplication;
let bare: INestApplication;
let r: Restaurant;
let job: ImportJob;
const store = memoryObjectStore();
const people = {} as Record<'manager' | 'host' | 'floor' | 'readOnly', Awaited<ReturnType<typeof signIn>>>;

beforeAll(async () => {
  tdb = await startTestDatabase();
  const clock = new FakeClock(new Date('2026-09-24T10:00:00Z'));
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, imports: { store } });
  bare = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'imports-sec');
  for (const [who, role] of [
    ['manager', 'location_manager'],
    ['host', 'host'],
    ['floor', 'floor_staff'],
    ['readOnly', 'read_only'],
  ] as const) {
    const user = await createStaff(app);
    await grant(app, user.id, r.scope, role);
    people[who] = await signIn(app, user.email);
  }
  job = await uploaded(r, 'reservations-semicolon.csv');
}, 180_000);

afterAll(async () => {
  await bare?.close();
  await app?.close();
  await tdb?.stop();
});

describe('import permissions (import.execute)', () => {
  it('a Location Manager uploads, lists, reads and requests the analysis', async () => {
    const own = await uploadFile(people.manager, r, fixture('guests.json'));
    expect(own.status).toBe(201);
    const created = ImportJob.parse(own.body);
    expect((await people.manager.send('get', r.path('/imports'))).status).toBe(200);
    expect((await people.manager.send('get', r.path(`/imports/${created.id}`))).status).toBe(200);
    const analyze = await people.manager.send(
      'post',
      r.path(`/imports/${created.id}/analyze`),
      { version: created.version },
      { headers: idempotency() },
    );
    expect(analyze.status).toBe(202);
  });

  it.each(['host', 'floor', 'readOnly'] as const)('%s cannot touch imports at all (403)', async (who) => {
    const browser = people[who];
    const up = await uploadFile(browser, r, fixture('guests.json'));
    expect([up.status, errorOf(up).code]).toEqual([403, 'FORBIDDEN']);
    expect((await browser.send('get', r.path('/imports'))).status).toBe(403);
    expect((await browser.send('get', r.path(`/imports/${job.id}`))).status).toBe(403);
    const analyze = await browser.send(
      'post',
      r.path(`/imports/${job.id}/analyze`),
      { version: 0 },
      { headers: idempotency() },
    );
    expect(analyze.status).toBe(403);
    const map = await browser.send(
      'post',
      r.path(`/imports/${job.id}/map`),
      { version: 0, mappings: [] },
      { headers: idempotency() },
    );
    expect(map.status).toBe(403);
  });

  it('no session is 401 on every route, and the upload body is never read', async () => {
    const server = () => request(app.getHttpServer());
    expect((await server().get(r.path('/imports'))).status).toBe(401);
    expect((await server().get(r.path(`/imports/${job.id}`))).status).toBe(401);
    const up = await server()
      .post(r.path('/imports'))
      .set(idempotency())
      .set('Content-Type', 'application/octet-stream')
      .send(fixture('guests.json'));
    expect(up.status).toBe(401);
    expect(
      (
        await server()
          .post(r.path(`/imports/${job.id}/analyze`))
          .set(idempotency())
          .send({ version: 0 })
      ).status,
    ).toBe(401);
  });

  it('writes need an Idempotency-Key and the CSRF token', async () => {
    const noKey = await r.admin.send('post', r.path('/imports'), fixture('guests.json'), {
      headers: { 'Content-Type': 'application/octet-stream' },
    });
    expect([noKey.status, errorOf(noKey).code]).toEqual([400, 'IDEMPOTENCY_KEY_REQUIRED']);
    const noCsrf = await r.admin.send('post', r.path('/imports'), fixture('guests.json'), {
      csrf: null,
      headers: { ...idempotency(), 'Content-Type': 'application/octet-stream' },
    });
    expect([noCsrf.status, errorOf(noCsrf).code]).toEqual([403, 'CSRF_INVALID']);
  });

  it('a reused Idempotency-Key with another file is refused, with the same file replayed', async () => {
    const key = idempotency();
    const first = await uploadFile(r.admin, r, fixture('reservations.xml'), { key });
    expect(first.status).toBe(201);
    const replay = await uploadFile(r.admin, r, fixture('reservations.xml'), { key });
    expect(replay.status).toBe(201);
    expect(replay.body.id).toBe(first.body.id);
    const other = await uploadFile(r.admin, r, fixture('guests.json'), { key });
    expect([other.status, errorOf(other).code]).toEqual([409, 'IDEMPOTENCY_MISMATCH']);
  });

  it('a malformed id is 404, like an unknown one', async () => {
    expect((await r.admin.send('get', r.path('/imports/not-a-uuid'))).status).toBe(404);
    expect((await r.admin.send('get', r.path('/imports/00000000-0000-7000-8000-000000000000'))).status).toBe(404);
  });
});

describe('import switched off', () => {
  it('without object storage the upload answers 503, never 500', async () => {
    const user = await createStaff(bare);
    await grant(bare, user.id, { organisationId: r.scope.organisationId }, 'organisation_admin');
    const admin = await signIn(bare, user.email);
    const res = await admin.send('post', r.path('/imports'), fixture('guests.json'), {
      headers: { ...idempotency(), 'Content-Type': 'application/octet-stream' },
    });
    expect([res.status, errorOf(res).code]).toEqual([503, 'IMPORT_UNAVAILABLE']);
    expect((await admin.send('get', r.path('/imports'))).status).toBe(200);
  });
});
