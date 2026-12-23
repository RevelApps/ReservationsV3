import type { INestApplication } from '@nestjs/common';
import { AttachmentLink } from '@guestit/contracts';
import { createDatabase, type Database, memoryObjectStore, scanAttachment } from '@guestit/backend';
import { createLogger } from '@guestit/observability/node';
import { Writable } from 'node:stream';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fakeScanner, png } from '../../src/modules/files/test-files';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { attach, newReservation, sendFile } from './attachments-setup';

// Block B30: the server decides who sees and changes attachments (FEAT-005
// P8; AUTHORIZATION-MATRIX.md). Viewing (list, link, content) needs
// reservation.read — every staff role; uploading and deleting need
// reservation.modify — not Floor Staff, not Read Only. A link is bound to
// the user it was issued to. Without a session: 401; without storage
// configured: 503 (attachments off), never a 500.

let tdb: TestDatabase;
let app: INestApplication;
let bare: INestApplication;
let worker: Database;
let r: Restaurant;
const store = memoryObjectStore();
const people = {} as Record<'floor' | 'readOnly' | 'host', Awaited<ReturnType<typeof signIn>>>;
const silent = createLogger({
  service: 'worker',
  level: 'fatal',
  destination: new Writable({ write: (_c, _e, d) => d() }),
});
let reservationId: string;
let cleanId: string;

beforeAll(async () => {
  tdb = await startTestDatabase();
  const clock = new FakeClock(new Date('2026-09-24T10:00:00Z'));
  app = await startTestApp({
    url: tdb.appUrl,
    memberships: false,
    clock,
    attachments: { store, linkSecret: 'security-test-link-secret-of-32-chars!!' },
  });
  bare = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  worker = createDatabase(tdb.appUrl, { maxConnections: 2 });
  r = await restaurant(app, 'files-sec');
  for (const [who, role] of [
    ['floor', 'floor_staff'],
    ['readOnly', 'read_only'],
    ['host', 'host'],
  ] as const) {
    const user = await createStaff(app);
    await grant(app, user.id, r.scope, role);
    people[who] = await signIn(app, user.email);
  }
  reservationId = await newReservation(r);
  const attachment = await attach(r, reservationId, png(1));
  await scanAttachment(
    { db: worker, store, scanner: fakeScanner(), logger: silent, now: () => clock.now() },
    r.scope,
    attachment.id,
    { number: 0, last: false },
  );
  cleanId = attachment.id;
}, 180_000);

afterAll(async () => {
  await worker?.destroy();
  await bare?.close();
  await app?.close();
  await tdb?.stop();
});

const listPath = () => r.path(`/reservations/${reservationId}/attachments`);

describe('attachment permissions', () => {
  it.each(['floor', 'readOnly'] as const)(
    '%s views and opens files, but cannot upload or delete (403)',
    async (who) => {
      const browser = people[who];
      expect((await browser.send('get', listPath())).status).toBe(200);
      const link = await browser.send('get', r.path(`/attachments/${cleanId}/link`));
      expect(link.status).toBe(200);
      expect((await browser.send('get', AttachmentLink.parse(link.body).url)).status).toBe(200);

      const up = await sendFile(browser, listPath(), png(2));
      expect(up.status).toBe(403);
      expect(errorOf(up).code).toBe('FORBIDDEN');
      const del = await browser.send('delete', r.path(`/attachments/${cleanId}`), undefined, {
        headers: idempotency(),
      });
      expect(del.status).toBe(403);
    },
  );

  it('a Host reads but does not upload: attachments are an advanced option (DR-202)', async () => {
    expect((await people.host.send('get', listPath())).status).toBe(200);
    expect((await sendFile(people.host, listPath(), png(3))).status).toBe(403);
    expect((await sendFile(r.admin, listPath(), png(3))).status).toBe(201);
  });

  it('a link works only for the user it was issued to', async () => {
    const issued = AttachmentLink.parse((await r.admin.send('get', r.path(`/attachments/${cleanId}/link`))).body);
    expect((await r.admin.send('get', issued.url)).status).toBe(200);
    const res = await people.host.send('get', issued.url);
    expect(res.status).toBe(404);
  });

  it('no session is 401 for every attachment route, and the body of an upload is never read', async () => {
    const server = () => request(app.getHttpServer());
    expect((await server().get(listPath())).status).toBe(401);
    expect((await server().get(r.path(`/attachments/${cleanId}/link`))).status).toBe(401);
    expect((await server().get(r.path(`/attachments/${cleanId}/content?token=1.x`))).status).toBe(401);
    const up = await server()
      .post(listPath())
      .set(idempotency())
      .set('Content-Type', 'application/octet-stream')
      .send(png(4));
    expect(up.status).toBe(401);
    expect(
      (
        await server()
          .delete(r.path(`/attachments/${cleanId}`))
          .set(idempotency())
      ).status,
    ).toBe(401);
  });

  it('a malformed id is 404, like an unknown one', async () => {
    expect((await r.admin.send('get', r.path('/attachments/not-a-uuid/link'))).status).toBe(404);
    expect((await r.admin.send('get', r.path('/reservations/not-a-uuid/attachments'))).status).toBe(404);
  });
});

describe('attachments switched off', () => {
  it('without object storage and a link secret the routes answer 503, never 500', async () => {
    const user = await createStaff(bare);
    await grant(bare, user.id, { organisationId: r.scope.organisationId }, 'organisation_admin');
    const admin = await signIn(bare, user.email);
    const up = await sendFile(admin, listPath(), png(5));
    expect(up.status).toBe(503);
    expect(errorOf(up).code).toBe('ATTACHMENTS_UNAVAILABLE');
    const link = await admin.send('get', r.path(`/attachments/${cleanId}/link`));
    expect(link.status).toBe(503);
    // Listing needs no storage: the metadata is in the database.
    expect((await admin.send('get', listPath())).status).toBe(200);
  });
});
